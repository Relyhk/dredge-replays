(function () {
  'use strict';
  const E = window.ReplayEngine;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const PH = ['uk', 'dr', 'm1', 'co', 'm2', 'et'];
  const PH_SHORT = { uk: 'UPK', dr: 'DRW', m1: 'M1', co: 'CMB', m2: 'M2', et: 'END' };

  const params = new URLSearchParams(location.search); // ?arch= and ?deck= come from the primer's links
  let manifest = null, cards = {}, filt = { deck: params.get('deck') || 'all', type: 'all', pd: 'all', arch: params.get('arch') || 'all', q: '' };
  let R = null; // current replay {meta, game, steps, i}

  // ---------- data ----------
  async function loadData() {
    const [m, c] = await Promise.all([fetch('games/manifest.json').then(r => r.json()), fetch('cards.json').then(r => r.json())]);
    manifest = m; cards = c;
  }

  // ---------- library ----------
  function renderFilters() {
    const decks = [...new Set(manifest.games.map(g => g.deck))];
    const types = [...new Set(manifest.games.map(g => g.type))];
    const row = (el, key, opts, labels) => {
      el.innerHTML = ['all', ...opts].map(o => `<button data-k="${key}" data-v="${o}" class="${filt[key] === o ? 'on' : ''}">${o === 'all' ? 'All' : esc(labels[o] || o)}</button>`).join('');
    };
    row($('#f-deck'), 'deck', decks, manifest.decks);
    row($('#f-type'), 'type', types, manifest.types);
    row($('#f-pd'), 'pd', ['OTP', 'OTD'], { OTP: 'On the play', OTD: 'On the draw' });
    const archs = [...new Set(manifest.games.map(g => g.archetype))].sort();
    $('#f-arch').innerHTML = `<option value="all">All archetypes</option>` + archs.map(a => `<option value="${esc(a)}" ${filt.arch === a ? 'selected' : ''}>${esc(a)}</option>`).join('');
  }
  function rec(games) {
    const w = games.filter(g => g.result === 'W').length, l = games.filter(g => g.result === 'L').length;
    return `${w}-${l} games`;
  }
  function renderLibrary() {
    renderFilters();
    const q = filt.q.toLowerCase();
    const games = filteredGames();
    $('#lib-count').textContent = `${games.length} games`;
    const groups = new Map();
    for (const g of games) {
      const k = g.deck + '/' + g.type;
      if (!groups.has(k)) groups.set(k, new Map());
      const mm = groups.get(k);
      if (!mm.has(g.match)) mm.set(g.match, []);
      mm.get(g.match).push(g);
    }
    let html = '';
    for (const [k, matches] of groups) {
      const all = [...matches.values()].flat();
      const [deck, type] = k.split('/');
      html += `<div class="group-h"><h2>${esc(manifest.decks[deck] || deck)} · ${esc(manifest.types[type] || type)}</h2><span class="rec">${matches.size} matches · ${rec(all)}</span></div><div class="folder">games/${esc(k)}/</div>`;
      const ms = [...matches.entries()].sort((a, b) => b[0].localeCompare(a[0]));
      for (const [mk, gs] of ms) {
        gs.sort((a, b) => a.game - b.game);
        const g0 = gs[0];
        const w = gs.filter(g => g.result === 'W').length, l = gs.filter(g => g.result === 'L').length;
        const mres = w > l ? 'W' : l > w ? 'L' : '';
        const who = (g0.code ? `<span class="code">${esc(g0.code)}</span> ` : '') + esc(g0.archetype) +
          (g0.opponent && g0.opponent !== g0.code ? ` <span class="meta">(${esc(g0.opponent)})</span>` : '');
        html += `<div class="match"><div class="match-top"><b>${who}</b><span class="res-${mres}">${w}-${l}</span></div>
          <div class="meta">${esc(g0.date)} · ${esc(mk)}</div><div class="games">` +
          gs.map(g => `<a class="gbtn" href="#/g/${g.id}"><span class="r ${g.result}">${g.result || '?'}</span> G${g.game} · ${g.playDraw}${g.endTurn ? ' · T' + g.endTurn : ''}${g.excluded ? ' · excl.' : ''}</a>`).join('') +
          `</div></div>`;
      }
    }
    $('#lib-list').innerHTML = html || '<p class="sub">No games match.</p>';
  }

  // ---------- replay ----------
  const built = new Map();
  async function buildGame(meta) {
    if (built.has(meta.id)) return built.get(meta.id);
    const text = await fetch('games/' + meta.path).then(r => r.text());
    const game = E.parseGame(text);
    const heroCards = (manifest.decklists[meta.list] || manifest.decklists[meta.deck] || '').split(/\n/).map(l => (l.match(/^\s*\d+\s+(.+?)\s*$/) || [])[1]).filter(Boolean);
    const eng = E.makeEngine(cards, { opponentName: meta.opponent, tokens: [], heroCards });
    const b = { meta, game, steps: eng.build(game).steps };
    built.set(meta.id, b);
    return b;
  }
  function filteredGames() {
    const q = filt.q.toLowerCase();
    return manifest.games.filter(g => (filt.deck === 'all' || g.deck === filt.deck) && (filt.type === 'all' || g.type === filt.type) &&
      (filt.pd === 'all' || g.playDraw === filt.pd) && (filt.arch === 'all' || g.archetype === filt.arch) &&
      (!q || (g.opponent + ' ' + g.code + ' ' + g.archetype + ' ' + g.match).toLowerCase().includes(q)));
  }

  async function openGame(id, stepIdx) {
    const meta = manifest.games.find(g => g.id === id);
    if (!meta) { location.hash = '#/'; return; }
    if (!R || R.meta.id !== id) {
      const b = await buildGame(meta);
      R = { meta, game: b.game, steps: b.steps, i: 0 };
      $('#scrub').max = R.steps.length - 1;
      $('#r-title').innerHTML = `${meta.code ? esc(meta.code) + ' ' : ''}G${meta.game} vs ${esc(meta.archetype)} <span class="res-${meta.result}">${meta.result}</span>`;
      $('#r-sub').textContent = [meta.deckLabel + (meta.listLabel ? ` (${meta.listLabel})` : ''), meta.typeLabel, meta.playDraw, meta.date, meta.opponent !== meta.code ? meta.opponent : ''].filter(Boolean).join(' · ');
    }
    show('replay');
    go(Math.max(0, Math.min(R.steps.length - 1, stepIdx || 0)), true);
  }

  function colorClass(name) {
    const e = cards[name] || (name === 'Insectile Abberation' ? 'Creature|U' : null);
    if (!e) return /token/i.test(name) ? '' : '';
    const [type, col] = e.split('|');
    if (/Land/.test(type)) return 'c-L';
    if (!col) return '';
    return col.length > 1 ? 'c-M' : 'c-' + col;
  }

  function counts(list) { const m = new Map(); for (const n of list) m.set(n, (m.get(n) || 0) + 1); return m; }
  function newOnes(cur, prev) {
    const p = counts(prev), out = new Map();
    for (const [n, c] of counts(cur)) { const d = c - (p.get(n) || 0); if (d > 0) out.set(n, d); }
    return out;
  }
  function chipsGrouped(list, prevList, opts = {}) {
    if (!list.length) return `<span class="empty">${opts.empty || '—'}</span>`;
    const fresh = newOnes(list, prevList || list);
    const c = counts(list);
    return [...c.entries()].map(([n, k]) =>
      `<span class="chip ${colorClass(n)} ${fresh.has(n) ? 'new' : ''}" data-card="${esc(n)}"><span class="n">${esc(n)}</span>${k > 1 ? `<span class="x">×${k}</span>` : ''}</span>`).join('');
  }
  function chipsBf(cardsList, prevList) {
    if (!cardsList.length) return '';
    // group identical name+tapped+token
    const key = c => `${c.name}|${c.tapped ? 1 : 0}|${c.unearthed ? 1 : 0}|${c.counters || ''}`;
    const prevNames = (prevList || cardsList).map(c => c.name);
    const fresh = newOnes(cardsList.map(c => c.name), prevNames);
    const groups = new Map();
    for (const c of cardsList) { const k = key(c); if (!groups.has(k)) groups.set(k, { c, n: 0 }); groups.get(k).n++; }
    return [...groups.values()].map(({ c, n }) =>
      `<span class="chip ${colorClass(c.name)} ${c.tapped ? 'tapped' : ''} ${c.tok ? 'tok' : ''} ${c.unearthed ? 'ue' : ''} ${fresh.has(c.name) ? 'new' : ''}" data-card="${esc(c.name)}"><span class="n">${esc(c.name.replace(/ Token$/, ' token'))}${c.counters ? ` +${c.counters}` : ''}</span>${n > 1 ? `<span class="x">×${n}</span>` : ''}</span>`).join('');
  }
  function creaturesIn(list) { return list.filter(n => /Creature/.test((cards[n] || '').split('|')[0])).length; }

  function renderSide(who, s, p) {
    const el = $('#side-' + who);
    const lifeCls = s.life < p.life ? 'down' : s.life > p.life ? 'up' : '';
    const handN = s.handHidden ? s.handExtra : s.hand.length;
    const handTxt = s.handHidden ? '?' : handN;
    const bfRow = (zone, label) => {
      const list = s.bf.filter(c => c.zone === zone), pl = p.bf.filter(c => c.zone === zone);
      return list.length ? `<div class="zone-label">${label}</div><div class="row">${chipsBf(list, pl)}</div>` : '';
    };
    const gyCre = creaturesIn(s.gy);
    const stats = `<div class="stats"><span class="who">${who === 'hero' ? 'YOU' : 'OPP'}</span><span class="life ${lifeCls}">${s.life}</span>
      <span class="pill" data-zone="hand">Hand <b>${handTxt}</b></span>
      <span class="pill" data-zone="lib">Library <b>${s.lib == null ? '?' : '≈' + s.lib}</b></span>
      <span class="pill ${s.gy.length !== p.gy.length ? 'flash' : ''}" data-zone="gy">GY <b>${s.gy.length}</b>${gyCre ? ` (${gyCre} cr.)` : ''}</span>
      <span class="pill ${s.ex.length !== p.ex.length ? 'flash' : ''}" data-zone="ex">Exile <b>${s.ex.length}</b></span></div>`;
    const bf = bfRow('creature', 'Creatures') + bfRow('other', 'Other permanents') + bfRow('land', 'Lands');
    const hand = s.handHidden ? `<div class="hidden-hand">Hand hidden (MTGO import)${s.handExtra ? '' : ''}</div>` : `<div class="row">${chipsGrouped(s.hand, p.hand, { empty: 'empty' })}</div>`;
    const gy = `<div class="row">${chipsGrouped(s.gy, p.gy, { empty: 'empty' })}</div>`;
    const ex = s.ex.length ? `<div class="zone-label">Exile</div><div class="row">${chipsGrouped(s.ex, p.ex)}</div>` : '';
    const parts = who === 'opp'
      ? [stats, `<div class="zone-label">Hand</div>${hand}`, `<div class="zone-label">Graveyard</div>${gy}`, ex, `<div class="zone">${bf || '<div class="zone-label">Battlefield</div><span class="empty">empty</span>'}</div>`]
      : [`<div class="zone">${bf || '<div class="zone-label">Battlefield</div><span class="empty">empty</span>'}</div>`, `<div class="zone-label">Graveyard</div>${gy}`, ex, `<div class="zone-label">Hand</div>${hand}`, stats];
    el.innerHTML = parts.join('');
  }

  function renderNow(st) {
    const sec = st.sec >= 0 ? R.game.sections[st.sec] : null;
    const used = new Set(sec ? sec.phases.map(e => e.phase) : []);
    const phases = sec ? `<div class="phases">${PH.map(p => `<span class="${st.phase === p ? 'on' : used.has(p) ? 'has' : ''}">${PH_SHORT[p]}</span>`).join('')}</div>` : '';
    const turnCls = st.who || '';
    let action;
    if (st.kind === 'start') action = `<div class="action">${esc(st.text)}</div>`;
    else if (st.kind === 'end') action = `<div class="action">🏁 ${esc(st.text)}</div>`;
    else if (st.kind === 'life') action = `<div class="action" style="font-size:14px">❤ ${esc(st.text)}</div>`;
    else action = `<div class="action"><span class="actor ${st.actor}">${st.actor === 'hero' ? 'YOU' : 'OPP'}</span>${esc(st.kind === 'note' ? '' : st.text)}</div>`;
    const note = st.note ? `<div class="note">💬 ${esc(st.note)}</div>` : '';
    // the few previous actions this turn, for context
    const prev = [];
    for (let j = R.i - 1; j >= 0 && prev.length < 3; j--) { const s = R.steps[j]; if (s.sec !== st.sec || s.kind === 'start') break; if (s.kind === 'action') prev.unshift(s.text); }
    $('#now').innerHTML = `<div class="turnline"><span class="turn ${turnCls}">${esc(st.label)}</span>${st.phase ? `<span class="sub">${E.PHASES[st.phase]}</span>` : ''}${phases}</div>${action}${note}` +
      (prev.length ? `<div class="prev">before: ${prev.map(esc).join(' → ')}</div>` : '');
  }

  function go(i, replace) {
    R.i = Math.max(0, Math.min(R.steps.length - 1, i));
    const st = R.steps[R.i], prevSt = R.steps[Math.max(0, R.i - 1)];
    renderSide('opp', st.state.opp, prevSt.state.opp);
    renderNow(st);
    renderSide('hero', st.state.hero, prevSt.state.hero);
    $('#scrub').value = R.i;
    $('#stepno').textContent = `${R.i + 1} / ${R.steps.length}`;
    document.querySelectorAll('[data-nav$="-"]').forEach(b => b.disabled = R.i === 0);
    document.querySelectorAll('[data-nav$="+"]').forEach(b => b.disabled = R.i === R.steps.length - 1);
    const h = `#/g/${R.meta.id}/${R.i}`;
    if (location.hash !== h) history.replaceState(null, '', h);
    if (!$('#sheet').classList.contains('hidden') && $('#sheet').dataset.kind === 'log') openLog();
    for (const h of hooks) { try { h.onStep && h.onStep(R); } catch (err) { console.error(err); } }
  }

  const phaseKey = (s) => `${s.sec}|${s.kind === 'start' ? 'start' : s.phase}`;
  function nav(kind) {
    const S = R.steps, i = R.i;
    if (kind === 'step+') return go(i + 1);
    if (kind === 'step-') return go(i - 1);
    if (kind === 'phase+') {
      const k = phaseKey(S[i]); let j = i + 1;
      while (j < S.length - 1 && phaseKey(S[j]) === k) j++;
      // land on the last action of the next phase so its whole effect is visible
      const k2 = phaseKey(S[j]); let e = j;
      while (e + 1 < S.length && phaseKey(S[e + 1]) === k2 && S[e + 1].kind !== 'start') e++;
      return go(S[j].kind === 'start' ? j : e);
    }
    if (kind === 'phase-') {
      // go to the end of the previous phase
      const k = phaseKey(S[i]); let j = i - 1;
      while (j > 0 && phaseKey(S[j]) === k) j--;
      return go(j);
    }
    if (kind === 'turn+') { let j = i + 1; while (j < S.length - 1 && S[j].kind !== 'start') j++; return go(j); }
    if (kind === 'turn-') {
      let j = i - 1; while (j > 0 && S[j].kind !== 'start') j--;
      if (j === i - 1 && j > 0) { j--; while (j > 0 && S[j].kind !== 'start') j--; }
      return go(j);
    }
    if (kind === 'log') return openLog();
  }

  // ---------- sheets ----------
  function openSheet(kind, title, html) {
    $('#sheet').dataset.kind = kind;
    $('#sheet-title').textContent = title;
    $('#sheet-body').innerHTML = html;
    $('#sheet').classList.remove('hidden');
  }
  function closeSheet() { $('#sheet').classList.add('hidden'); }
  function openLog() {
    const S = R.steps; let html = '<div class="turn-jump">';
    S.forEach((s, j) => { if (s.kind === 'start' && s.sec >= 0) html += `<button data-jump="${j}">${s.who === 'hero' ? 'You' : 'Opp'} ${R.game.sections[s.sec].turn}</button>`; });
    html += '</div>';
    let lastSec = null, lastPh = null;
    S.forEach((s, j) => {
      if (s.sec !== lastSec) { html += `<div class="log-turn ${s.who || ''}" id="lt-${s.sec}">${esc(s.label)}</div>`; lastSec = s.sec; lastPh = null; }
      if (s.kind === 'start') { html += `<div class="log-step ${j === R.i ? 'cur' : j < R.i ? 'done' : ''}" data-jump="${j}">— start of turn —</div>`; return; }
      if (s.phase && s.phase !== lastPh) { html += `<div class="log-phase">${E.PHASES[s.phase]}</div>`; lastPh = s.phase; }
      const who = s.actor ? `<span class="a ${s.actor}">${s.actor === 'hero' ? 'YOU' : 'OPP'}</span>` : '';
      html += `<div class="log-step ${j === R.i ? 'cur' : j < R.i ? 'done' : ''}" data-jump="${j}">${who}${esc(s.kind === 'note' ? '💬 ' + s.note : s.text)}${s.kind !== 'note' && s.note ? ` <span class="sub">💬 ${esc(s.note)}</span>` : ''}</div>`;
    });
    const wasOpen = !$('#sheet').classList.contains('hidden') && $('#sheet').dataset.kind === 'log';
    const scroll = $('#sheet-body').scrollTop;
    openSheet('log', 'Game log', html);
    const cur = $('#sheet-body .log-step.cur');
    if (wasOpen) $('#sheet-body').scrollTop = scroll;
    if (cur) cur.scrollIntoView({ block: 'center' });
  }
  function openInfo() {
    const g = R.game, m = R.meta;
    const dl = manifest.decklists[m.list] || manifest.decklists[m.deck] || '';
    const hand = (g.heroHand || []).join(', ');
    const ohand = g.oppHand ? g.oppHand.join(', ') : 'hidden';
    const html = `<dl class="info">
      <dt>Result</dt><dd>${esc(m.result)} — ${esc(g.end)}</dd>
      <dt>Folder</dt><dd class="folder">games/${esc(m.path)}</dd>
      <dt>Mulligans</dt><dd>You ${g.heroMulls} · Opp ${g.oppMulls}</dd>
      <dt>Your opening hand</dt><dd>${esc(hand)}</dd>
      <dt>Opp opening hand</dt><dd>${esc(ohand)}</dd>
      ${g.grades ? `<dt>Grades</dt><dd>${esc(g.grades)}</dd>` : ''}
      ${g.problems ? `<dt>Problems</dt><dd>${esc(g.problems)}</dd>` : ''}
      ${g.notes ? `<dt>Notes</dt><dd>${esc(g.notes)}</dd>` : ''}
      ${m.review ? `<dt>Claude's review</dt><dd>${esc(m.review)}</dd>` : ''}
      <dt>Your list (${esc(m.deckLabel)}${m.listLabel ? ', ' + esc(m.listLabel) : ''})</dt><dd><pre>${esc(dl)}</pre></dd>
      <dt>Raw log</dt><dd><a class="gbtn" href="games/${esc(m.path)}" target="_blank" rel="noopener">Open text file</a></dd>
      <dt>Note</dt><dd class="sub">Board state is rebuilt from the log text. Library counts are estimates, and MTGO imports only give life totals at the end of each turn.</dd>
    </dl>`;
    openSheet('info', 'Game info', html);
  }
  function openZone(who, zone) {
    const s = R.steps[R.i].state[who];
    const names = { hand: 'Hand', gy: 'Graveyard', ex: 'Exile', lib: 'Library' };
    let list = zone === 'lib' ? [] : s[zone];
    let html;
    if (zone === 'lib') html = `<p>About ${s.lib == null ? '?' : s.lib} cards left. The exact order isn't tracked.</p>`;
    else if (zone === 'hand' && s.handHidden) html = '<p>Hidden in MTGO imports.</p>';
    else html = `<div class="row">${chipsGrouped(list, list, { empty: 'empty' })}</div>`;
    openSheet('zone', `${who === 'hero' ? 'Your' : 'Opp'} ${names[zone]} (${zone === 'lib' ? s.lib : list.length})`, html);
  }
  function viewCard(name) {
    const v = $('#cardview'), img = v.querySelector('img');
    const real = name.replace(/ Token$/, '');
    v.querySelector('.cap').textContent = name + ' — tap to close';
    img.src = `https://api.scryfall.com/cards/named?fuzzy=${encodeURIComponent(real)}&format=image&version=normal`;
    img.onerror = () => { v.querySelector('.cap').textContent = `${name}: no image found. Tap to close.`; };
    v.classList.remove('hidden');
  }

  // ---------- routing ----------
  function show(view) {
    $('#library').classList.toggle('hidden', view !== 'library');
    $('#replay').classList.toggle('hidden', view !== 'replay');
  }
  function route() {
    const m = location.hash.match(/^#\/g\/([^/]+)(?:\/(\d+))?/);
    closeSheet();
    if (m) openGame(m[1], m[2] ? parseInt(m[2]) : 0);
    else { show('library'); renderLibrary(); }
    for (const h of hooks) { try { h.onRoute && h.onRoute(m ? 'replay' : 'library'); } catch (err) { console.error(err); } }
  }

  // ---------- events ----------
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-k],[data-nav],[data-jump],[data-card],[data-zone],#btn-back,#btn-info,#sheet-close,#cardview');
    if (!t) { if (e.target.id === 'sheet') closeSheet(); return; }
    if (t.id === 'cardview') { t.classList.add('hidden'); return; }
    if (t.dataset.k) { filt[t.dataset.k] = t.dataset.v; renderLibrary(); libChanged(); return; }
    if (t.dataset.nav) { nav(t.dataset.nav); return; }
    if (t.dataset.jump) { const j = parseInt(t.dataset.jump); if ($('#sheet').dataset.kind !== 'log' || true) go(j); return; }
    if (t.dataset.card) { viewCard(t.dataset.card); return; }
    if (t.dataset.zone) { openZone(t.closest('.side').id === 'side-hero' ? 'hero' : 'opp', t.dataset.zone); return; }
    if (t.id === 'btn-back') { location.hash = '#/'; return; }
    if (t.id === 'btn-info') { openInfo(); return; }
    if (t.id === 'sheet-close') { closeSheet(); return; }
  });
  function libChanged() { for (const h of hooks) { try { h.onRoute && h.onRoute('library'); } catch (err) { console.error(err); } } }
  $('#f-arch').addEventListener('change', (e) => { filt.arch = e.target.value; renderLibrary(); libChanged(); });
  $('#f-search').addEventListener('input', (e) => { filt.q = e.target.value; renderLibrary(); });
  $('#scrub').addEventListener('input', (e) => go(parseInt(e.target.value)));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeSheet(); $('#cardview').classList.add('hidden'); return; }
    if (!R || $('#replay').classList.contains('hidden') || e.target.tagName === 'INPUT') return;
    const k = { ArrowRight: e.shiftKey ? 'phase+' : 'step+', ArrowLeft: e.shiftKey ? 'phase-' : 'step-', ArrowDown: 'turn+', ArrowUp: 'turn-', PageDown: 'turn+', PageUp: 'turn-' }[e.key];
    if (k) { e.preventDefault(); nav(k); }
  });
  window.addEventListener('hashchange', route);

  // plugin API (review.js uses it)
  const hooks = [];
  window.ReplayApp = {
    addHook: (h) => hooks.push(h), get R() { return R; }, go: (i) => go(i), buildGame, filteredGames,
    get manifest() { return manifest; }, openSheet, closeSheet, esc,
    open: (id, i) => { location.hash = `#/g/${id}/${i}`; },
  };
  window.addEventListener('load', () => {});
  loadData().then(async () => { for (const h of hooks) { if (h.onReady) { try { await h.onReady(); } catch (err) { console.error(err); } } } route(); }).catch(err => { document.body.insertAdjacentHTML('beforeend', `<p style="padding:20px">Could not load games: ${esc(err.message)}</p>`); });
})();
