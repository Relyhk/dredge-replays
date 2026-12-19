/* Card search: find every moment a card shows up, on your side, the
 * opponent's side or either, across the games the library filters show.
 * A "moment" is a step whose action names the card (cast, draw, mill,
 * reveal, attack, dies, exiled...) plus the opening hand. The results list
 * the games with the card and their record, and a bar in the replay steps
 * through the moments one by one, across games. */
(function () {
  'use strict';
  const A = window.ReplayApp;
  const $ = (s) => document.querySelector(s);
  const esc = A.esc;
  const KEY = 'dredge-replays-cardsearch-v1';
  let S = { card: '', side: 'any', firstOnly: false };
  let hits = [];          // [{game meta, step, side, text, label}]
  let running = 0, names = [];
  const cache = new Map(); // gameId|card -> moments

  function load() { try { Object.assign(S, JSON.parse(localStorage.getItem(KEY)) || {}); } catch (e) { /* private mode */ } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* ignore */ } }

  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function countIn(side, name) {
    const n = name.toLowerCase(), eq = (x) => String(x).toLowerCase() === n;
    return side.hand.filter(eq).length + side.bf.filter(c => eq(c.name)).length + side.gy.filter(eq).length + side.ex.filter(eq).length;
  }
  // which side the card belongs to on this step: the side whose zones changed for it, else the side that acted
  function sideOf(b, j, name) {
    const s = b.steps[j], p = b.steps[Math.max(0, j - 1)];
    const lib = s.fromLib || {};
    for (const who of ['hero', 'opp']) if ((lib[who] || []).some(x => x.toLowerCase() === name.toLowerCase())) return who;
    const dh = countIn(s.state.hero, name) !== countIn(p.state.hero, name);
    const dO = countIn(s.state.opp, name) !== countIn(p.state.opp, name);
    if (dh && !dO) return 'hero';
    if (dO && !dh) return 'opp';
    if (countIn(s.state.hero, name) && !countIn(s.state.opp, name)) return 'hero';
    if (countIn(s.state.opp, name) && !countIn(s.state.hero, name)) return 'opp';
    return s.actor || s.who || 'hero';
  }
  function momentsOf(b, name) {
    const ck = b.meta.id + '|' + name.toLowerCase();
    if (cache.has(ck)) return cache.get(ck);
    const re = new RegExp('(^|[^A-Za-z])' + reEsc(name) + '($|[^A-Za-z])', 'i');
    const out = [];
    b.steps.forEach((s, j) => {
      if (s.kind === 'start' && s.sec === -1) {
        for (const who of ['hero', 'opp']) if (s.state[who].hand.some(x => x.toLowerCase() === name.toLowerCase()))
          out.push({ step: j, side: who, text: 'Opening hand', label: s.label });
        return;
      }
      if (s.kind !== 'action' || !re.test(s.text || '')) return;
      out.push({ step: j, side: sideOf(b, j, name), text: s.text, label: s.label });
    });
    cache.set(ck, out);
    return out;
  }
  const keep = (m) => S.side === 'any' || m.side === S.side;

  async function search() {
    const name = canonical(S.card);
    if (!name) { hits = []; renderBox(); return; }
    S.card = name; save();
    const my = ++running;
    hits = [];
    const games = A.filteredGames();
    setMsg(`Searching ${games.length} games…`);
    for (let k = 0; k < games.length; k++) {
      const b = await A.buildGame(games[k]);
      if (my !== running) return; // a newer search started
      let ms = momentsOf(b, name).filter(keep);
      if (S.firstOnly && ms.length) ms = [ms[0]];
      for (const m of ms) hits.push(Object.assign({ meta: games[k] }, m));
      if (k % 15 === 14) setMsg(`Searching… ${k + 1} of ${games.length} games`);
    }
    renderBox();
  }
  function canonical(q) {
    q = (q || '').trim(); if (!q) return '';
    const l = q.toLowerCase();
    return names.find(n => n.toLowerCase() === l) || names.find(n => n.toLowerCase().startsWith(l)) || q;
  }

  // ---- library box ----
  function setMsg(t) { const el = $('#cs-msg'); if (el) el.textContent = t; }
  function box() {
    let el = $('#cs-lib');
    if (!el) { el = document.createElement('div'); el.id = 'cs-lib'; $('#lib-list').before(el); }
    return el;
  }
  function summary() {
    if (!S.card) return '';
    if (!hits.length) return `<div class="sub" id="cs-msg">No moments for <b>${esc(S.card)}</b> in the games shown.</div>`;
    const byGame = new Map();
    for (const h of hits) { if (!byGame.has(h.meta.id)) byGame.set(h.meta.id, []); byGame.get(h.meta.id).push(h); }
    const gs = [...byGame.values()].map(v => v[0].meta);
    const w = gs.filter(g => g.result === 'W').length, l = gs.filter(g => g.result === 'L').length;
    const sideTxt = { any: 'either side', hero: 'your side', opp: "the opponent's side" }[S.side];
    let html = `<div class="cs-sum"><b>${esc(S.card)}</b> on ${sideTxt}: ${hits.length} moment${hits.length > 1 ? 's' : ''} in ${gs.length} game${gs.length > 1 ? 's' : ''}, <b>${w}-${l}</b> in those games.</div>
      <div class="rv-actions"><button data-cs="go" data-i="0" class="primary">Step through moments ⏩</button></div><div class="cs-list">`;
    for (const [, v] of byGame) {
      const g = v[0].meta;
      html += `<div class="cs-game"><div><span class="r ${g.result}">${g.result || '?'}</span> <b>${esc(g.code || g.date)}</b> G${g.game} · ${esc(g.playDraw)} vs ${esc(g.archetype)} <span class="sub">· ${esc(g.deckLabel)}</span></div>` +
        v.map(h => `<a class="cs-m" data-cs="go" data-i="${hits.indexOf(h)}" href="#/g/${esc(g.id)}/${h.step}"><span class="a ${h.side}">${h.side === 'hero' ? 'YOU' : 'OPP'}</span> ${esc(h.label)} · ${esc(h.text)}</a>`).join('') + '</div>';
    }
    return html + '</div>';
  }
  function renderBox() {
    const el = box();
    const sideBtn = (v, t) => `<button data-cs-side="${v}" class="${S.side === v ? 'on' : ''}">${t}</button>`;
    el.innerHTML = `<div class="cs-card"><div class="rv-head"><b>Find a card</b><span class="sub">filters above apply</span></div>
      <div class="cs-row"><input id="cs-q" type="search" list="cs-names" placeholder="Card name, e.g. Bojuka Bog" value="${esc(S.card)}" autocomplete="off">
      <button data-cs="search" class="primary">Search</button></div>
      <datalist id="cs-names">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <div class="filter-row cs-sides">${sideBtn('any', 'Either side')}${sideBtn('hero', 'Yours')}${sideBtn('opp', "Opponent's")}
      <label class="cs-first"><input type="checkbox" id="cs-first" ${S.firstOnly ? 'checked' : ''}> First sighting per game only</label></div>
      <div id="cs-res">${summary()}</div></div>`;
  }

  // ---- replay bar ----
  function bar() {
    let el = $('#cs-bar');
    if (!el) { el = document.createElement('div'); el.id = 'cs-bar'; $('#board').before(el); }
    return el;
  }
  let cur = -1;
  function renderBar(R) {
    const el = bar();
    if (cur < 0 || !hits.length || !R) { el.classList.add('hidden'); return; }
    // keep the index in step with where the user is
    const here = hits.findIndex(h => h.meta.id === R.meta.id && h.step === R.i);
    if (here >= 0) cur = here;
    const h = hits[cur], on = h.meta.id === R.meta.id && h.step === R.i;
    el.classList.remove('hidden');
    el.innerHTML = `<button data-cs="prev" ${cur === 0 ? 'disabled' : ''} aria-label="Previous moment">‹</button>
      <div class="cs-bar-t"><b>🔎 ${esc(S.card)}</b> · ${cur + 1} of ${hits.length}${on ? '' : ' <span class="sub">(you moved away)</span>'}</div>
      <button data-cs="next" ${cur === hits.length - 1 ? 'disabled' : ''} aria-label="Next moment">›</button>
      <button data-cs="close" class="rv-x" aria-label="Stop card search">✕</button>`;
  }
  function goHit(i) {
    if (!hits.length) return;
    cur = Math.max(0, Math.min(hits.length - 1, i));
    const h = hits[cur];
    if (A.R && A.R.meta.id === h.meta.id) A.go(h.step); else A.open(h.meta.id, h.step);
  }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-cs],[data-cs-side]');
    if (!t) return;
    if (t.dataset.csSide) { const q = $('#cs-q'); if (q) S.card = canonical(q.value); S.side = t.dataset.csSide; save(); renderBox(); if (S.card) search(); return; }
    const a = t.dataset.cs;
    if (a === 'search') { S.card = $('#cs-q').value; search(); }
    else if (a === 'go') { e.preventDefault(); goHit(parseInt(t.dataset.i) || 0); }
    else if (a === 'next') goHit(cur + 1);
    else if (a === 'prev') goHit(cur - 1);
    else if (a === 'close') { cur = -1; renderBar(A.R); }
  });
  document.addEventListener('keydown', (e) => { if (e.target.id === 'cs-q' && e.key === 'Enter') { S.card = e.target.value; search(); } });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'cs-first') { const q = $('#cs-q'); if (q) S.card = canonical(q.value); S.firstOnly = e.target.checked; save(); if (S.card) search(); }
  });

  A.addHook({
    onReady: async () => {
      load();
      const set = new Set();
      try { Object.keys(await fetch('cards.json').then(r => r.json())).forEach(n => set.add(n)); } catch (e) { /* optional */ }
      names = [...set].sort();
    },
    onStep: (R) => renderBar(R),
    onRoute: (view) => { if (view === 'library') { renderBox(); if (S.card) search(); } },
  });
})();
