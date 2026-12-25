// Matchup primer. Text comes from primer.json; records and replay links come from games/manifest.json.
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const SECTIONS = [['speed', 'How to pace it'], ['stop', 'What to disrupt'], ['strong', 'What they have trouble with'], ['beware', 'Watch out for']];
  let P = null, games = [], byId = new Map(), pace = 'all';
  // record filters: play/draw and game 1/postboard, each off (null) or one value
  const REC = { side: [['OTP', 'On the play'], ['OTD', 'On the draw']], stage: [['g1', 'Game 1'], ['post', 'Postboard']] };
  const rec = { side: null, stage: null };

  // "{game-id}" in a bullet becomes a link to that replay
  function text(s) {
    return esc(s).replace(/\s*\{((?:mo|pt)-\w+)\}/g, (_, id) => {
      const g = byId.get(id);
      if (!g) return '';
      return ` <a class="p-ref" href="index.html#/g/${id}" aria-label="Replay: ${g.result === 'W' ? 'win' : 'loss'} on turn ${esc(g.endTurn)}">▶ <b class="${esc(g.result)}">${esc(g.result)}</b> T${esc(g.endTurn)}</a>`;
    }).replace(/(<\/a>)([.,])/g, '$1');
  }
  // one entry per match; matchResult looks like "W-2-1" from our side
  const matches = (gs) => [...new Map(gs.map(g => [`${g.deck}/${g.type}/${g.match}`, g])).values()];
  const tally = (ms) => `${ms.filter(g => g.matchResult[0] === 'W').length}-${ms.filter(g => g.matchResult[0] === 'L').length}`;
  const gameTally = (gs) => `${gs.filter(g => g.result === 'W').length}-${gs.filter(g => g.result === 'L').length}`;
  const filtered = () => !!(rec.side || rec.stage);
  const inFilter = (g) => (!rec.side || g.playDraw === rec.side) && (!rec.stage || (g.game === 1) === (rec.stage === 'g1'));
  const filterName = () => Object.keys(REC).filter(k => rec[k]).map(k => REC[k].find(o => o[0] === rec[k])[1].toLowerCase()).join(', ');
  // the Turbo and Repurposer lists are different decks, so their results are listed separately
  const OWN = { 'turbo-dredge': 'Turbo list', 'repurposer-dredge': 'Repurposer list' };
  const byList = (gs, count) => [['', gs.filter(g => !OWN[g.deck])], ...Object.entries(OWN).map(([d, n]) => [n, gs.filter(g => g.deck === d)])]
    .filter(p => p[1].length).map(p => `${p[0]} ${count(p[1])}`.trim()).join(' · ');
  const mtgoGames = (m) => games.filter(g => m.archetypes.includes(g.archetype) && !g.excluded && g.type !== 'playtest');
  // MTGO only; self-playtest results stay out. Whole matches by default, single games
  // when a filter is on, because one match mixes play/draw and pre/postboard games.
  function record(m) {
    const mtgo = mtgoGames(m);
    if (!mtgo.length) {
      const tested = games.some(g => m.archetypes.includes(g.archetype) && !g.excluded);
      return tested ? 'No MTGO matches yet. Based on playtests.' : 'No counted games yet. Based on decklists.';
    }
    if (filtered()) {
      const gs = mtgo.filter(inFilter);
      if (!gs.length) return `No MTGO games yet (${filterName()})`;
      return `MTGO games (${filterName()}): ${byList(gs, gameTally)}${gs.length < 8 ? ' · small sample' : ''}`;
    }
    const ms = matches(mtgo);
    return `MTGO matches: ${byList(ms, tally)}${ms.length < 3 ? ' · small sample' : ''}`;
  }
  function renderRecordFilter(list) {
    $('#p-rec-filter').innerHTML = '<span class="p-label">Record</span>' + Object.entries(REC).map(([k, opts]) => `<span class="p-pair">${opts.map(([v, label]) =>
      `<button data-rec="${k}" data-val="${v}" aria-pressed="${rec[k] === v}" class="${rec[k] === v ? 'on' : ''}">${label}</button>`).join('')}</span>`).join('');
    const gs = filtered() ? list.flatMap(mtgoGames).filter(inFilter) : [];
    $('#p-rec-total').textContent = !filtered() ? '' : gs.length ? `Decks shown, MTGO games (${filterName()}): ${byList(gs, gameTally)}` : `Decks shown: no MTGO games yet (${filterName()})`;
  }
  function sideboard(m) {
    const sb = P.sideboard, plan = sb.published && sb.plans[m.id];
    if (!plan) return '';
    const cards = (l) => l && l.length ? esc(l.join(', ')) : 'nothing';
    const rows = plan.boards.map(b => `<p>${b.when ? `<b>${esc(b.when)}</b><br>` : ''}In: ${cards(b.in)}<br>Out: ${cards(b.out)}</p>`).join('');
    return `<div class="p-sec p-side"><h4>Sideboard</h4>${rows}${plan.notes ? `<p>${text(plan.notes)}</p>` : ''}</div>`;
  }
  function item(m) {
    const secs = SECTIONS.map(([k, label]) => `<div class="p-sec"><h4>${label}</h4><ul>${m[k].map(b => `<li>${text(b)}</li>`).join('')}</ul></div>`).join('');
    const played = m.archetypes.filter(a => games.some(g => g.archetype === a));
    const links = played.map(a => `<a href="index.html?arch=${encodeURIComponent(a)}">All ${esc(a)} replays</a>`).join(' · ');
    return `<details class="p-item" id="${esc(m.id)}"><summary><div class="p-top"><h3>${esc(m.name)}</h3><span class="p-pace">${esc(P.paces[m.pace])}</span>` +
      `${m.share ? `<span class="p-share">${m.share.toFixed(1)}% of 5-0s</span>` : ''}</div><p class="p-line">${esc(m.headline)}</p><p class="p-rec">${esc(record(m))}</p></summary>` +
      `<div class="p-body">${secs}${sideboard(m)}<div class="p-foot">${m.open ? `<p class="p-open">${esc(m.open)}</p>` : ''}${m.note ? `<p>${esc(m.note)}</p>` : ''}` +
      `<p>${links ? links + ' · ' : ''}Updated ${esc(m.updated)}</p></div></div></details>`;
  }
  function render() {
    const q = $('#p-search').value.trim().toLowerCase();
    const open = new Set([...document.querySelectorAll('.p-item[open]')].map(d => d.id));
    $('#p-paces').innerHTML = [['all', 'All'], ...Object.entries(P.paces)].map(([k, v]) => `<button data-pace="${k}" aria-pressed="${pace === k}" class="${pace === k ? 'on' : ''}">${esc(v)}</button>`).join('');
    const hit = (m) => (pace === 'all' || m.pace === pace) && (!q || [m.name, m.headline, m.note, ...m.archetypes, ...SECTIONS.flatMap(s => m[s[0]])].join(' ').toLowerCase().includes(q));
    const list = P.matchups.filter(hit);
    renderRecordFilter(list);
    const stock = list.filter(m => m.share).sort((a, b) => b.share - a.share), other = list.filter(m => !m.share);
    $('#p-list').innerHTML = (stock.length ? `<h2 class="p-group">Current gauntlet</h2>${stock.map(item).join('')}` : '') +
      (other.length ? `<h2 class="p-group">Other decks we've played</h2>${other.map(item).join('')}` : '') ||
      '<p class="sub">No matchup fits that search. Try a deck name, or a card like Bojuka Bog.</p>';
    for (const id of open) { const d = document.getElementById(id); if (d) d.open = true; }
  }
  function openHash() {
    const d = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (d && d.classList.contains('p-item')) { d.open = true; d.scrollIntoView(); }
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pace]');
    if (b) { pace = b.dataset.pace; render(); document.querySelector(`[data-pace="${pace}"]`).focus(); }
    const f = e.target.closest('[data-rec]');
    if (f) {
      const { rec: k, val } = f.dataset;
      rec[k] = rec[k] === val ? null : val; // tapping the active filter clears it
      render(); document.querySelector(`[data-rec="${k}"][data-val="${val}"]`).focus();
    }
  });
  // keep the open matchup in the address, so a reload or a shared link lands on it
  $('#p-list').addEventListener('toggle', (e) => { if (e.target.open) history.replaceState(null, '', '#' + e.target.id); }, true);
  $('#p-search').addEventListener('input', render);
  window.addEventListener('hashchange', openHash);

  const get = (u) => fetch(u, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); });
  Promise.all([get('primer.json'), get('games/manifest.json')]).then(([p, m]) => {
    P = p; games = m.games; byId = new Map(games.map(g => [g.id, g]));
    $('#p-basics').innerHTML = `<h2>In every matchup</h2><ul>${P.basics.map(b => `<li>${text(b)}</li>`).join('')}</ul>` +
      (P.sideboard.published ? '' : `<p class="sub">${esc(P.sideboard.note)}</p>`);
    render(); openHash();
  }).catch(err => { $('#p-list').innerHTML = `<p class="sub">Couldn't load the primer (${esc(err.message)}). Reload the page to try again.</p>`; });
})();
