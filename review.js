/* Review plugin: questions in review.json name some cards. Every time one of
 * those cards first becomes visible on your side (opening hand, draw, mill,
 * reveal, search), that step is a "moment". Jump to the next moment you
 * haven't answered, pick an option, export the answers as CSV.
 * Answers live in this browser's localStorage (per device). */
(function () {
  'use strict';
  const A = window.ReplayApp;
  const $ = (s) => document.querySelector(s);
  const esc = A.esc;
  const KEY = 'dredge-replays-review-v1';
  let questions = [], qid = null, active = false, store = { answers: {} };
  const momentsCache = new Map(); // gameId -> moments

  function load() { try { store = JSON.parse(localStorage.getItem(KEY)) || store; } catch (e) { /* private mode */ } store.answers = store.answers || {}; }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* ignore */ } }
  const Q = () => questions.find(q => q.id === qid) || questions[0];

  // ---- finding moments ----
  function momentsOf(b, q) {
    const ck = b.meta.id + '|' + q.id;
    if (momentsCache.has(ck)) return momentsCache.get(ck);
    const out = [];
    b.steps.forEach((s, j) => {
      // only cards leaving your library: opening hand, draws, mills, reveals, searches
      const lib = (s.fromLib && s.fromLib.hero) || [];
      const seen = q.cards.filter(c => lib.includes(c));
      if (!seen.length) return;
      // key from the step's content, so answers stay put if detection rules change
      const base = `${b.meta.id}|${q.id}|${s.sec}|${s.text}`;
      const dup = out.filter(x => x.base === base).length;
      out.push({ step: j, seen, base, key: `${base}|${dup}`, alt: `${b.meta.id}|${q.id}|${s.label}|${s.text}|${dup}` });
    });
    momentsCache.set(ck, out);
    return out;
  }
  // answers that came from a CSV (saved on the site, or imported here); answers made in this browser win
  let shared = {};
  const ans = (m) => store.answers[m.key] || shared[m.alt] || (store.imported || {})[m.alt] || null;
  const answered = (m) => !!ans(m);
  function parseCsv(text) {
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    const [h, ...body] = rows.filter(r => r.length > 1);
    return body.map(r => Object.fromEntries(h.map((k, i) => [k, r[i] || ''])));
  }
  function indexRows(rows) {
    const out = {}, seen = {};
    for (const r of rows) {
      if (!r.game_id || !r.answer) continue;
      const base = `${r.game_id}|${r.question}|${r.turn}|${r.action}`;
      const n = seen[base] = (seen[base] === undefined ? 0 : seen[base] + 1);
      out[`${base}|${n}`] = r;
    }
    return out;
  }

  async function nextUnanswered(fromCurrent) {
    const q = Q(); if (!q) return;
    const games = A.filteredGames();
    const R = A.R;
    let gi = R && fromCurrent ? games.findIndex(g => g.id === R.meta.id) : -1;
    const startStep = R && gi >= 0 && fromCurrent ? R.i : -1;
    setStatus('Searching…');
    for (let k = 0; k <= games.length; k++) {
      const idx = gi < 0 ? k : (gi + k) % games.length;
      if (k === games.length && gi < 0) break;
      const g = games[idx]; if (!g) break;
      const b = await A.buildGame(g);
      const ms = momentsOf(b, q).filter(m => !answered(m) && (k > 0 || m.step > startStep));
      if (ms.length) { active = true; A.open(g.id, ms[0].step); return; }
    }
    setStatus('No unanswered moments left in the games shown. Change the filters on the games page to review others.');
  }

  async function progress() {
    const q = Q(); const games = A.filteredGames(); let total = 0, done = 0;
    for (const g of games) { const ms = momentsOf(await A.buildGame(g), q); total += ms.length; done += ms.filter(answered).length; }
    return { total, done };
  }

  // ---- answering ----
  function record(m, answer) {
    const R = A.R, s = R.steps[m.step], h = s.state.hero, o = s.state.opp, meta = R.meta;
    const old = ans(m) || {};
    store.answers[m.key] = {
      question: Q().id, answer, note: old.note || '', answered_at: new Date().toISOString(),
      game_id: meta.id, match: meta.code || meta.match, deck: meta.deckLabel, type: meta.typeLabel, archetype: meta.archetype,
      game: meta.game, play_draw: meta.playDraw, result: meta.result, turn: s.label, phase: s.phase || '', step: m.step,
      seen: m.seen.join(' + '), action: s.text, decided_at: R.steps[R.i].label + (R.i === m.step ? '' : ' (later)'), life_you: h.life, life_opp: o.life,
      hand: h.hand.join('; '), gy_size: h.gy.length,
      gy_creatures: h.gy.filter(n => /Creature/.test(((window.__cards || {})[n] || ''))).length,
      battlefield: h.bf.map(c => c.name).join('; '),
    };
    save();
  }

  // ---- UI ----
  function setStatus(t) { const el = $('#rv-status'); if (el) el.textContent = t; }
  function panel() {
    let el = $('#review');
    if (!el) { el = document.createElement('div'); el.id = 'review'; $('#side-hero').after(el); }
    return el;
  }
  function renderPanel(R) {
    const el = panel();
    const q = Q();
    if (!active || !q || !R) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const b = { meta: R.meta, steps: R.steps };
    const ms = momentsOf(b, q);
    const m = ms.find(x => x.step === R.i);
    const btns = (mm) => { const a = ans(mm);
      return `<div class="rv-opts">${q.options.map(o => `<button data-rv-key="${esc(mm.key)}" data-rv-ans="${esc(o)}" class="${a && a.answer === o ? 'on' : ''}">${esc(o)}</button>`).join('')}</div>`; };
    let body = '';
    if (m) {
      const a = ans(m);
      body = `<div class="rv-seen">Seen now: <b>${esc(m.seen.join(' + '))}</b></div><div class="rv-prompt">${esc(q.prompt)} Not sure yet? Just keep stepping; it stays open below.</div>
        ${btns(m)}<input id="rv-note" data-rv-key="${esc(m.key)}" type="text" placeholder="Note (optional)" value="${esc(a ? a.note : '')}" ${a ? '' : 'disabled'}>`;
    }
    // earlier moments in this game still waiting for an answer
    const pending = ms.filter(x => x.step < R.i && !answered(x));
    if (pending.length) {
      body += `<div class="rv-pending-h">Still open from earlier in this game (${pending.length})</div>` +
        pending.map(x => `<div class="rv-pending"><div class="sub"><a href="#/g/${esc(R.meta.id)}/${x.step}">${esc(R.steps[x.step].label)}</a> · ${esc(x.seen.join(' + '))}: ${esc(R.steps[x.step].text)}</div>${btns(x)}</div>`).join('');
    }
    if (!body) body = `<div class="rv-prompt sub">No ${esc(q.cards.join(' / '))} moment on this step.</div>`;
    el.innerHTML = `<div class="rv-head"><b>Review:</b> ${esc(q.label)}<button class="rv-x" data-rv="exit" aria-label="Stop reviewing">✕</button></div>${body}
      <div class="rv-actions"><button data-rv="next" class="primary">Next unanswered ⏩</button><span id="rv-status" class="sub"></span></div>`;
  }
  async function renderLibraryBox() {
    let box = $('#rv-lib');
    if (!box) { box = document.createElement('div'); box.id = 'rv-lib'; $('#lib-list').before(box); }
    if (!questions.length) { box.innerHTML = ''; return; }
    const n = Object.values(store.answers).filter(a => a.question === Q().id).length;
    box.innerHTML = `<div class="rv-card"><div class="rv-head"><b>Card review</b>
      <select id="rv-q" aria-label="Question">${questions.map(q => `<option value="${esc(q.id)}" ${q.id === Q().id ? 'selected' : ''}>${esc(q.label)}</option>`).join('')}</select></div>
      <div class="sub" id="rv-prog">${n} answered on this device. Counting moments in the games shown…</div>
      <div class="rv-actions"><button data-rv="start" class="primary">Start / continue</button><button data-rv="export">Download CSV</button><button data-rv="copy">Copy CSV</button><button data-rv="import">Import CSV</button><input type="file" id="rv-file" accept=".csv,text/csv" hidden></div></div>`;
    const p = await progress();
    const el = $('#rv-prog'); if (el) el.textContent = `${p.done} of ${p.total} moments answered in the games shown (filters apply). New answers are saved in this browser; answers already on the site show everywhere. Use Download CSV and Import CSV to move new ones between devices.`;
  }

  function csv() {
    const rows = Object.values(store.answers);
    const mine = new Set(rows.map(r => `${r.game_id}|${r.question}|${r.turn}|${r.action}`));
    for (const r of Object.values(Object.assign({}, shared, store.imported || {}))) if (!mine.has(`${r.game_id}|${r.question}|${r.turn}|${r.action}`)) rows.push(r);
    const cols = ['question', 'answer', 'note', 'match', 'game', 'play_draw', 'result', 'deck', 'type', 'archetype', 'turn', 'phase', 'seen', 'action',
      'life_you', 'life_opp', 'hand', 'gy_size', 'gy_creatures', 'battlefield', 'decided_at', 'game_id', 'step', 'answered_at'];
    const q = (v) => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    return [cols.join(','), ...rows.map(r => cols.map(c => q(r[c])).join(','))].join('\n');
  }

  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-rv],[data-rv-ans]');
    if (!t) return;
    if (t.dataset.rvAns) {
      const R = A.R, key = t.dataset.rvKey;
      const m = momentsOf({ meta: R.meta, steps: R.steps }, Q()).find(x => x.key === key);
      if (m) { record(m, t.dataset.rvAns); renderPanel(R); }
      return;
    }
    const a = t.dataset.rv;
    if (a === 'exit') { active = false; renderPanel(A.R); }
    else if (a === 'next') nextUnanswered(true);
    else if (a === 'import') $('#rv-file').click();
    else if (a === 'start') { active = true; nextUnanswered(false); }
    else if (a === 'export') {
      const url = URL.createObjectURL(new Blob([csv()], { type: 'text/csv' }));
      const link = document.createElement('a'); link.href = url; link.download = `review-${Q().id}.csv`; document.body.appendChild(link); link.click(); link.remove();
    } else if (a === 'copy') {
      try { await navigator.clipboard.writeText(csv()); t.textContent = 'Copied'; } catch (err) { t.textContent = 'Copy failed'; }
    }
  });
  document.addEventListener('change', async (e) => {
    if (e.target.id === 'rv-file' && e.target.files[0]) {
      const rows = parseCsv(await e.target.files[0].text());
      store.imported = Object.assign(store.imported || {}, indexRows(rows)); save();
      momentsCache.clear(); renderLibraryBox(); return;
    }
    if (e.target.id === 'rv-q') { qid = e.target.value; store.qid = qid; save(); renderLibraryBox(); }
    if (e.target.id === 'rv-note') {
      const a = store.answers[e.target.dataset.rvKey];
      if (a) { a.note = e.target.value; save(); }
    }
  });

  A.addHook({
    onReady: async () => {
      load();
      try { shared = indexRows(parseCsv(await fetch('review_answers.csv').then(r => r.ok ? r.text() : ''))); } catch (e) { shared = {}; }
      try { questions = await fetch('review.json').then(r => r.json()); } catch (e) { questions = []; }
      qid = store.qid && questions.some(q => q.id === store.qid) ? store.qid : (questions[0] || {}).id;
      try { window.__cards = await fetch('cards.json').then(r => r.json()); } catch (e) { /* optional */ }
    },
    onStep: (R) => renderPanel(R),
    onRoute: (view) => { if (view === 'library') renderLibraryBox(); },
  });
})();
