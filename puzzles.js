/* Lethal puzzles page. All rules live in puzzle-engine.js; this file only shows the board and collects taps. */
(function () {
  'use strict';
  const E = window.PuzzleEngine, $ = q => document.querySelector(q);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COLORNAME = { B: 'black', R: 'red', G: 'green', C: 'colourless', W: 'white', U: 'blue' };
  let DATA = null, P = null, hist = [], cur = null, helped = false, busy = false, answer = null, done = false, epoch = 0;

  // ---------- storage ----------
  const KEY = 'lethal-puzzles-v1';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const save = (id, v) => { const d = load(), rank = { lucky: 1, helped: 2, solved: 3 }; if ((rank[v] || 0) > (rank[d[id]] || 0)) { d[id] = v; try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) { /* private mode */ } } };

  // ---------- solver in the background ----------
  function ask(fn, ...a) {
    return new Promise(res => {
      const here = () => res(fn === 'guaranteed' ? E.guaranteed(a[0], a[1]) : fn === 'block' ? E.bestBlock(a[0], 2000) : fn === 'solve' ? E.solve(a[0], 5000) : E.judge(a[0], a[1], a[2]));
      let w; try { w = new Worker('puzzle-worker.js'); } catch (e) { return setTimeout(here, 20); }
      w.onmessage = m => { w.terminate(); if (m.data && m.data.error) { console.error(m.data.error); here(); } else res(m.data); };
      w.onerror = () => { w.terminate(); setTimeout(here, 20); };
      w.postMessage({ fn, a });
    });
  }

  // ---------- sheet ----------
  let onClose = null;
  function sheet(title, html, close) {
    $('#ps-title').textContent = title; $('#ps-body').innerHTML = html; $('#psheet').classList.remove('hidden'); $('#ps-body').scrollTop = 0; onClose = close || null;
  }
  function closeSheet() { $('#psheet').classList.add('hidden'); const f = onClose; onClose = null; if (f) f(); }
  function hideSheet() { onClose = null; $('#psheet').classList.add('hidden'); }
  /** Show options; resolves to the chosen index, or null when closed. */
  function choose(title, opts, intro) {
    return new Promise(res => {
      sheet(title, (intro ? `<p>${intro}</p>` : '') + opts.map((o, i) => `<button class="opt" data-i="${i}" ${o.off ? 'disabled' : ''}><span>${o.html || esc(o.t)}</span>${o.s ? `<small>${esc(o.s)}</small>` : ''}</button>`).join(''), () => res(null));
      $('#ps-body').querySelectorAll('.opt').forEach(b => b.onclick = () => { hideSheet(); res(+b.dataset.i); });
    });
  }
  let tt; function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => e.classList.remove('on'), 2200); }

  // ---------- list ----------
  function showList() {
    P = null; epoch++; hideSheet(); $('#play').classList.add('hidden'); $('#list').classList.remove('hidden'); document.title = 'Lethal Puzzles';
    const d = load(), name = { solved: ['ok', 'Solved'], helped: ['part', 'With help'], lucky: ['part', 'Lucky kill'] };
    $('#plist').innerHTML = DATA.puzzles.map((p, i) => { const s = name[d[p.id]] || ['', ''];
      return `<a class="pz" href="#/p/${p.id}"><span class="no">${i + 1}</span><span class="mid"><b>${esc(p.title)}</b><span class="sub">${esc(p.arch)} · turn ${p.turn} · opponent at ${p.oppLife}</span></span><span><span class="stars" aria-label="Difficulty ${p.stars} of 5">${'★'.repeat(p.stars)}</span><span class="st ${s[0]}" style="display:block">${s[1]}</span></span></a>`; }).join('');
    window.scrollTo(0, 0);
  }

  // ---------- one puzzle ----------
  function start(p) {
    P = p; epoch++; hist = []; helped = false; answer = null; done = false; busy = false; hideSheet();
    cur = E.make(Object.assign({}, p, { seed: (Math.random() * 1e9) | 0 })); E.shuffle(cur, true); cur.log = [];
    $('#list').classList.add('hidden'); $('#play').classList.remove('hidden');
    const i = DATA.puzzles.indexOf(p); document.title = p.title + ' · Lethal Puzzles';
    $('#p-title').textContent = `${i + 1}. ${p.title}`; $('#p-sub').textContent = `${p.deck} vs ${p.arch}, turn ${p.turn}`;
    render(); window.scrollTo(0, 0);
  }
  const shape = c => c.t === 'L' ? 'c-L' : { B: 'c-B', R: 'c-R', G: 'c-G' }[(E.parseCost(c.cost || '').pips[0])] || '';
  const mana = (k, n) => `<span class="m m-${k}">${n > 1 ? n : ''}${k}</span>`;
  function group(list, key) { const m = new Map(); for (const x of list) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return [...m.values()]; }

  function render() {
    const s = answer ? answer.states[answer.i].s : cur, plays = answer ? [] : E.plays(s);
    const live = !answer && !done && !busy && !s.q.length;
    const can = n => plays.some(p => p.n === n && (p.a === 'land' || !p.cost || E.payments(s, p.cost).length));
    const names = l => group(l.slice().sort(order), x => x);
    const cardChip = (g, zone, on) => `<button class="chip ${shape(E.CARDS[g[0]] || {})} ${on ? 'can' : ''}" data-zone="${zone}" data-n="${esc(g[0])}"><span class="n">${g[0] === '?' ? 'Unknown card' : esc(g[0])}</span>${g.length > 1 ? `<span class="x">×${g.length}</span>` : ''}</button>`;
    const perm = g => { const p = g[0], c = E.CARDS[p.n];
      return `<button class="chip ${shape(c)} ${p.tap ? 'tapped' : ''} ${c.token ? 'tok' : ''} ${p.ue ? 'ue' : ''} ${E.isCreature(p.n) && p.sick && !p.ue ? 'sick' : ''}" data-id="${p.id}"><span class="n">${esc(p.n)}</span>${c.t === 'C' ? `<span class="pt">${c.p}/${c.d}</span>` : ''}${g.length > 1 ? `<span class="x">×${g.length}</span>` : ''}</button>`; };
    const bf = f => group(s.bf.filter(f).sort((a, b) => a.n < b.n ? -1 : a.n > b.n ? 1 : a.tap - b.tap), p => p.n + p.tap + p.ue + (E.isCreature(p.n) && p.sick)).map(perm).join('') || '<span class="empty">none</span>';
    const oppG = f => group(s.opp.filter(f), o => o.n + !!o.tap + o.d).map(g => `<button class="chip ${g[0].tap ? 'tapped' : ''}" data-opp="${g[0].id}"><span class="n">${esc(g[0].n)}</span>${g[0].cr ? `<span class="pt">${g[0].p}/${g[0].d}</span>` : ''}${g.length > 1 ? `<span class="x">×${g.length}</span>` : ''}</button>`).join('');
    const pool = E.COLORS.filter(c => s.pool[c]).map(c => mana(c, s.pool[c])).join('');
    const from = answer ? (answer.i ? answer.states[answer.i - 1].s.log.length : 0) : hist.length ? hist[hist.length - 1].s.log.length : 0;
    const said = s.log.slice(from).filter(t => !/ for \{|^Sacrifice Eldrazi Spawn for/.test(t));
    const pend = s.q.length && s.q[s.q.length - 1].k !== 'blocks';
    const strip = busy ? '<div class="said"><div class="last">Opponent is choosing blocks…</div></div>'
      : pend && !answer ? `<div class="said ask"><span>${esc(questionTitle(s))}</span><button class="big go" data-act="choice">Choose</button></div>`
      : `<div class="said">${said.length ? said.map((t, i) => `<div class="${i === said.length - 1 ? 'last' : ''}">${esc(t)}</div>`).join('') : `<div class="last">${answer ? 'The answer, one play at a time.' : hist.length ? 'Mana added.' : `Deal ${s.ol} this turn.${s.top ? ` You are shown the top ${s.top} cards of your library.` : ''}`}</div>`}</div>`;
    $('#pboard').innerHTML = `
      <div class="side opp"><div class="stats"><span class="who">OPPONENT</span><span class="life" id="ol">${s.ol}</span></div>
        <div class="zone-label">Creatures</div><div class="row">${oppG(o => o.cr) || '<span class="empty">none</span>'}</div>
        ${s.opp.some(o => !o.cr) ? `<div class="zone-label">Other permanents</div><div class="row">${oppG(o => !o.cr)}</div>` : ''}</div>
      ${strip}
      <div class="side hero"><div class="stats"><span class="who">YOU</span><span class="life">${s.ml}</span><span class="pill">Library <b>${s.lib.length}</b></span><span class="pill">${s.ph === 'm1' ? 'Main 1' : 'Main 2'}</span><span class="pill">${s.land ? 'Land played' : 'Land drop left'}</span><span class="pool" aria-label="Mana pool">${pool}</span></div>
        <div class="zone-label">Creatures</div><div class="row">${bf(p => E.isCreature(p.n))}</div>
        <div class="zone-label">Lands and others</div><div class="row">${bf(p => !E.isCreature(p.n))}</div>
        <div class="zone-label">Hand (${s.hand.length})</div><div class="row">${names(s.hand).map(g => cardChip(g, 'hand', live && can(g[0]) && plays.some(p => p.n === g[0] && p.from !== 'gy' && p.a !== 'unearth'))).join('') || '<span class="empty">empty</span>'}</div>
        ${s.top ? `<div class="zone-label">Top of your library, in this order (${s.top} known)</div><div class="row">${s.lib.slice(0, s.top).map(n => cardChip([n], 'top', false)).join('')}</div>` : ''}
        ${s.adv.length ? `<div class="zone-label">On an adventure</div><div class="row">${names(s.adv).map(g => cardChip(g, 'adv', false)).join('')}</div>` : ''}
        <div class="zone-label">Graveyard (${s.gy.length})</div><div class="row">${names(s.gy).map(g => cardChip(g, 'gy', live && plays.some(p => p.n === g[0] && (p.from === 'gy' || p.a === 'unearth') && (!p.cost || E.payments(s, p.cost).length)))).join('') || '<span class="empty">empty</span>'}</div></div>`;
    $('#pbar').innerHTML = answer
      ? `<div class="g"><button data-act="aprev" ${answer.i ? '' : 'disabled'}>Back</button><button data-act="anext" class="go" ${answer.i < answer.states.length - 1 ? '' : 'disabled'}>Next play</button><button data-act="aquit">Play it myself</button></div>`
      : `<div class="g"><button data-act="undo" ${hist.length && !busy ? '' : 'disabled'}>Undo</button><button data-act="restart" ${busy ? 'disabled' : ''}>Restart</button><button data-act="attack" ${live && s.ph === 'm1' && s.bf.some(E.canAttack) ? '' : 'disabled'}>Attack</button><button data-act="hint" ${busy ? 'disabled' : ''}>Hint</button><button data-act="end" ${busy || done ? 'disabled' : ''}>End turn</button></div>`;
  }
  const TYPE = { C: 0, S: 1, L: 2 };
  function order(a, b) { const x = TYPE[(E.CARDS[a] || {}).t] ?? 3, y = TYPE[(E.CARDS[b] || {}).t] ?? 3; return x - y || (a < b ? -1 : a > b ? 1 : 0); }

  // ---------- doing things ----------
  function commit(acts) {
    let s = cur;
    try { for (const x of acts) s = E.apply(s, x); } catch (e) { console.error(e); toast('That is not legal right now'); return false; }
    hist.push({ s: cur, acts }); cur = s; after(); return true;
  }
  async function after() {
    // the opponent blocks
    if (cur.q.length && cur.q[cur.q.length - 1].k === 'blocks') {
      const ep = epoch; busy = true; render();
      const m = await ask('block', cur); if (ep !== epoch) return;
      busy = false; const x = { a: 'block', m }; hist[hist.length - 1].acts.push(x); cur = E.apply(cur, x);
    }
    render();
    if (cur.ol <= 0) return finish(true);
    if (cur.lost) return finish(false, 'You drew from an empty library.');
    if (cur.q.length) question();
  }
  const Q = { take: f => f.src === 'Malevolent Rumble' ? 'Rumble: take a permanent' : `${f.src}: take a land`, druidMill: () => 'Druid: mill four?', druidLand: () => 'Druid died: return a land', mutt: () => 'Mutt: discard a card?', draw: () => 'Draw or dredge?', way: () => 'Winding Way: creature or land?', vandal: () => 'Vandal: exile a creature card?' };
  function questionTitle(s) { const f = s.q[s.q.length - 1]; return Q[f.k](f); }
  async function question() {
    const s = cur, f = s.q[s.q.length - 1], cs = E.choices(s);
    if (f.k === 'druidLand' && cs.length === 1) return commit(cs);
    const label = c => {
      if (f.k === 'druidMill') return c.n ? 'Mill four' : 'Do not mill';
      if (f.k === 'draw') return c.n ? 'Dredge Stinkweed Imp (mill 5)' : 'Draw a card';
      if (f.k === 'mutt') return c.n ? 'Discard ' + (c.n === '?' ? 'the unknown card' : c.n) : 'Do not discard';
      if (f.k === 'way') return c.n === 'land' ? 'Land' : 'Creature';
      if (f.k === 'vandal') return c.n ? `Exile ${c.n} to exile ${s.opp.find(o => o.id === c.tgt).n}` : 'Exile nothing';
      return c.n || 'Take nothing';
    };
    const i = await choose(questionTitle(s), cs.map(c => ({ t: label(c) })), f.from ? 'Revealed: ' + esc(f.from.join(', ')) : '');
    if (i !== null && cur === s) commit([cs[i]]);
  }
  const paidWith = (s, p) => {
    const nm = id => s.bf.find(x => x.id === id).n, short = n => n.replace(' Settlement', '').replace("Survivors' ", '');
    const parts = []; let used = 0;
    for (const m of p.mana) { if (m.a === 'spawn') parts.push('sacrifice Spawn'); else if (m.cr) parts.push(`${short(nm(m.id))} tapping ${nm(m.cr)} {${m.as}}`); else parts.push(`${short(nm(m.id))} {${m.as}}`); used++; }
    const tot = Object.values(p.use).reduce((a, b) => a + b, 0); if (tot > used) parts.unshift(`${tot - used} floating`);
    return parts.join(', ');
  };
  const icons = t => esc(t).replace(/\{([WUBRGC])\}/g, (_, c) => mana(c, 1));
  async function payFor(s, cost) {
    const inPool = E.poolPays(s, cost);
    if (inPool.length === 1) return { mana: [], use: inPool[0] };
    const useTxt = u => Object.entries(u).map(([c, n]) => `${n} ${COLORNAME[c]}`).join(', ');
    if (inPool.length) { const i = await choose('Which mana do you spend?', inPool.map(u => ({ t: useTxt(u) }))); return i === null ? null : { mana: [], use: inPool[i] }; }
    const ps = E.payments(s, cost); if (!ps.length) { toast('Not enough mana'); return null; }
    if (ps.length === 1) return ps[0];
    const i = await choose('How do you pay?', ps.map(p => ({ html: icons(paidWith(s, p)) })), 'Or close this and tap the lands yourself.'); return i === null ? null : ps[i];
  }
  async function doPlay(p) {
    const s = cur, x = { a: p.a, n: p.n, from: p.from };
    if (p.targets) { const ts = p.targets; let i = 0; if (ts.length > 1) i = await choose('Return which creature?', ts.map(t => ({ t }))); if (i === null) return; x.tgt = ts[i]; }
    if (p.permTargets) { const ts = p.permTargets, nm = t => t === 'face' ? 'The opponent' : typeof t === 'string' ? s.opp.find(o => o.id === t).n + ' (theirs)' : s.bf.find(b => b.id === t).n + ' (yours)'; const i = await choose('Choose a target', ts.map(t => ({ t: nm(t) }))); if (i === null) return; x.tgt = ts[i]; }
    if (p.sac) { x.sacs = await pickMany(`Sacrifice three for ${x.tgt}`, s.bf.filter(b => E.isCreature(b.n)), 3, 'Sacrifice'); if (!x.sacs) return; }
    if (p.a === 'cycle') { const fs = [...new Set(s.lib.filter(n => (E.CARDS[n] || {}).forest))]; if (fs.length) { const i = await choose('Find which land?', fs.map(t => ({ t, s: E.CARDS[t].etbTap ? 'enters tapped' : '' }))); if (i === null) return; x.find = fs[i]; } }
    let pre = [];
    if (p.cost) { const pay = await payFor(s, p.cost); if (!pay) return; pre = pay.mana; x.use = pay.use; }
    if (cur === s) commit(pre.concat([x]));
  }
  /** Pick creatures. exact = how many are needed (0 = any number, at least one). */
  function pickMany(title, list, exact, verb) {
    return new Promise(res => {
      const on = new Set(), sorted = list.slice().sort((a, b) => a.n < b.n ? -1 : a.n > b.n ? 1 : a.tap - b.tap);
      const draw = () => {
        const ok = exact ? on.size === exact : on.size > 0;
        $('#ps-body').innerHTML = sorted.map(p => `<button class="opt ${on.has(p.id) ? 'on' : ''}" data-id="${p.id}" aria-pressed="${on.has(p.id)}"><span>${esc(p.n)} <small>${E.CARDS[p.n].p}/${E.CARDS[p.n].d}${E.CARDS[p.n].token ? ' token' : ''}${p.ue ? ' unearthed' : ''}${p.tap ? ' tapped' : ''}</small></span><span>${on.has(p.id) ? '✓' : ''}</span></button>`).join('')
          + `<div class="rowb">${exact ? '' : '<button class="big" id="pm-all">Select all</button>'}<button class="big go" id="pm-go" ${ok ? '' : 'disabled'}>${verb}${exact ? ` (${on.size}/${exact})` : ''}</button></div>`;
        $('#ps-body').querySelectorAll('[data-id]').forEach(b => b.onclick = () => { const i = +b.dataset.id; if (on.has(i)) on.delete(i); else if (!exact || on.size < exact) on.add(i); draw(); });
        $('#pm-go').onclick = () => { hideSheet(); res([...on]); };
        if (!exact) $('#pm-all').onclick = () => { sorted.forEach(p => on.add(p.id)); draw(); };
      };
      sheet(title, '', () => res(null)); draw();
    });
  }
  function cardText(n) {
    const c = DATA.cards[n]; const T = { 'Eldrazi Spawn': 'Token. Sacrifice it: add {C}.', Plant: 'Token.', Zombie: "Token. Decayed: it can't block, and is sacrificed after it attacks.", Food: 'Token. {2}, tap, sacrifice: gain 3 life. It is not needed in these puzzles.' };
    return c ? `<div class="ctext"><b><span>${esc(n)}</span><span>${esc(c.cost)}</span></b><span class="dimt">${esc(c.type)} ${esc(c.pt)}</span>\n${esc(c.text)}</div>` : T[n] ? `<div class="ctext">${T[n]}</div>` : '';
  }
  const LABEL = { land: () => 'Play it', cast: p => p.from === 'gy' ? 'Flashback' : 'Cast', cycle: () => 'Forestcycle', macabre: () => 'Discard it (exile nothing)', sweep: () => 'Cast Forktail Sweep', unearth: () => 'Unearth' };
  function tapCard(n, zone) {
    const s = cur, ps = answer || done || busy || s.q.length || zone === 'top' ? [] : E.plays(s).filter(p => p.n === n && (zone === 'gy' ? p.from === 'gy' || p.a === 'unearth' : zone === 'adv' ? p.from === 'adv' : p.from !== 'gy' && p.from !== 'adv' && p.a !== 'unearth'));
    if (ps.length === 1 && ps[0].a === 'land') return commit([ps[0]]);
    sheet(n === '?' ? 'Unknown card' : n, ps.map((p, i) => { const ok = !p.cost || E.payments(s, p.cost).length || E.poolPays(s, p.cost).length; return `<button class="opt ${ok ? 'go' : ''}" data-i="${i}" ${ok ? '' : 'disabled'}><span>${LABEL[p.a](p)}</span><small style="color:inherit">${ok ? (p.sac ? 'sacrifice three creatures' : p.cost ? '{' + E.parseCost(p.cost).pips.reduce((a, c) => a.concat(c), E.parseCost(p.cost).g ? [E.parseCost(p.cost).g] : []).join('}{') + '}' : 'free') : 'not enough mana'}</small></button>`; }).join('') + (n === '?' ? '<p>In the answer, library cards stay hidden because the kill does not need them.</p>' : cardText(n)));
    $('#ps-body').querySelectorAll('.opt').forEach(b => b.onclick = () => { hideSheet(); doPlay(ps[+b.dataset.i]); });
  }
  function tapPerm(id) {
    const s = cur, p = (answer ? answer.states[answer.i].s : s).bf.find(b => b.id === id); if (!p) return; const c = E.CARDS[p.n];
    if (answer || done || busy || s.q.length) return sheet(p.n, cardText(p.n));
    if (c.t === 'L' && !p.tap) {
      if (c.m === '*') {
        const crs = group(s.bf.filter(b => E.isCreature(b.n) && !b.tap), b => b.n + b.ue + (b.sick && !b.ue)).map(g => g[0]);
        sheet(p.n, `<div class="lands"><span class="who">Tap just the land</span><button class="big" data-as="C">${mana('C', 1)}</button></div>` + crs.map(b => `<div class="lands"><span class="who">Also tap ${esc(b.n)}</span>${['B', 'R', 'G'].map(k => `<button class="big" data-as="${k}" data-cr="${b.id}" aria-label="${COLORNAME[k]}">${mana(k, 1)}</button>`).join('')}</div>`).join('') + (crs.length ? '' : '<p class="dimt">You have no untapped creature to tap for colour.</p>'));
        $('#ps-body').querySelectorAll('[data-as]').forEach(b => b.onclick = () => { hideSheet(); commit([Object.assign({ a: 'mana', id, as: b.dataset.as }, b.dataset.cr ? { cr: +b.dataset.cr } : {})]); });
        return;
      }
      if (c.m.length === 1) return commit([{ a: 'mana', id, as: c.m }]);
      return choose(p.n, [...c.m].map(k => ({ html: 'Add ' + mana(k, 1) }))).then(i => { if (i !== null) commit([{ a: 'mana', id, as: c.m[i] }]); });
    }
    if (p.n === 'Eldrazi Spawn') return choose(p.n, [{ html: 'Sacrifice for ' + mana('C', 1) }]).then(i => { if (i !== null) commit([{ a: 'spawn', id }]); });
    sheet(p.n, (p.ue ? '<p>Unearthed: it has haste, and it is exiled if it leaves the battlefield.</p>' : c.t === 'C' && p.sick ? '<p>It came in this turn, so it cannot attack.</p>' : '') + cardText(p.n));
  }

  // ---------- finishing, hints, answer ----------
  const isPlay = x => !['mana', 'spawn', 'pick', 'block'].includes(x.a);
  const nextId = () => { const i = DATA.puzzles.indexOf(P); return (DATA.puzzles[i + 1] || {}).id; };
  async function finish(won, why) {
    done = true; const ep = epoch, states = hist.map(h => h.s).concat(won ? [] : [cur]), acts = hist.map(h => h.acts), n = acts.flat().filter(isPlay).length;
    render();
    const head = won ? '<div class="verdict w">Lethal!</div>' : `<div class="verdict l">Not dead yet</div><p>${esc(why || `The opponent is still at ${cur.ol}.`)}</p>`;
    sheet(won ? 'Solved' : 'Turn over', head + '<p class="dimt">Checking your line…</p>');
    const j = await ask('judge', states, acts, won); if (ep !== epoch || !done) return;
    const next = nextId(), nextB = next ? `<a class="big go" href="#/p/${next}">Next puzzle</a>` : '<a class="big go" href="#/">All puzzles</a>';
    const plays = k => `${k} play${k === 1 ? '' : 's'}`;
    const game = `<p class="dimt">${esc(P.result)}${P.answer ? ' ' + esc(P.answer) : ''} <a style="color:var(--gold)" href="index.html${P.replay}">See this turn in the replay</a></p>`;
    if (won) {
      save(P.id, helped ? 'helped' : j.sure ? 'solved' : 'lucky');
      const slip = j.slip >= 0 && j.slip < acts.length ? acts[j.slip] : null;
      sheet('Solved', head + (j.sure ? `<p>${P.top ? 'That kill uses only the library cards you were shown.' : 'That kill works whatever your library holds.'} You used ${plays(n)}${n > P.best ? `; the shortest line is ${P.best}` : n === P.best ? ', which is as short as it gets' : ''}.</p>` : `<p>It worked, but you needed help from your library.${slip ? ` The sure kill was gone after: <b>${esc(describe(slip, states[j.slip]))}</b>.` : ''}</p>`) + game + `<div class="rowb"><button class="big" id="f-ans">Show the shortest line</button>${nextB}</div>`);
    } else {
      const slip = j.slip >= 0 && j.slip < acts.length ? acts[j.slip] : null, still = j.slip === states.length - 1;
      sheet('Turn over', head + (still ? '<p>You still had a sure kill from here. Keep going.</p>' : slip ? `<p>You had a sure kill until: <b>${esc(describe(slip, states[j.slip]))}</b>.</p>` : '') + `<div class="rowb">${still ? '<button class="big go" id="f-cont">Keep playing</button>' : slip ? '<button class="big go" id="f-back">Go back to that point</button>' : '<button class="big go" id="f-re">Try again</button>'}<button class="big" id="f-ans">Show the answer</button></div>`);
      if ($('#f-back')) $('#f-back').onclick = () => { cur = hist[j.slip].s; hist = hist.slice(0, j.slip); done = false; hideSheet(); render(); };
      if ($('#f-cont')) $('#f-cont').onclick = () => { done = false; hideSheet(); render(); if (cur.q.length) question(); };
      if ($('#f-re')) $('#f-re').onclick = () => start(P);
    }
    $('#f-ans').onclick = showAnswer;
  }
  /** Plain words for one play. */
  function describe(acts, s) {
    const x = acts.find(isPlay) || acts[0], nm = id => (s.bf.find(b => b.id === id) || {}).n;
    if (x.a === 'mana') return `tapping ${nm(x.id)}${x.cr ? ' and ' + nm(x.cr) : ''} for {${x.as}}`;
    if (x.a === 'spawn') return 'sacrificing Eldrazi Spawn for mana';
    if (x.a === 'pick') return x.n === null || x.n === false ? 'declining the trigger' : x.n === true ? 'milling four' : `choosing ${x.n}`;
    if (x.a === 'attack') return `attacking with ${x.ids.map(nm).join(', ')}`;
    if (x.a === 'land') return `playing ${x.n}`;
    if (x.a === 'cycle') return `forestcycling Generous Ent${x.find ? ' for ' + x.find : ''}`;
    if (x.a === 'unearth') return `unearthing ${x.n}`;
    if (x.a === 'sweep') return 'casting Forktail Sweep'; if (x.a === 'macabre') return 'discarding Faerie Macabre';
    return `${x.from === 'gy' ? 'flashing back' : 'casting'} ${x.n}${x.tgt && typeof x.tgt === 'string' && E.CARDS[x.tgt] ? ' on ' + x.tgt : ''}${x.sacs ? ', sacrificing ' + x.sacs.map(nm).join(', ') : ''}`;
  }
  function hint() {
    sheet('Hint', `<p>${esc(P.hint)}</p><button class="opt" id="h-chk"><span>Do I still have a sure kill?</span></button><button class="opt" id="h-next"><span>Show me the next play</span><small>counts as help</small></button><button class="opt" id="h-ans"><span>Show the whole answer</span><small>counts as help</small></button><p id="h-out" aria-live="polite"></p>`);
    const out = t => { if ($('#h-out')) $('#h-out').textContent = t; };
    $('#h-chk').onclick = async () => { out('Checking…'); const g = await ask('guaranteed', cur, 6000); out(g === true ? 'Yes. There is a kill from here that needs no luck from your library.' : g === false ? 'No. From here you need help from your library. Undo and look for something else.' : 'This position is too big to check in time. Try undoing a step.'); };
    $('#h-next').onclick = async () => { out('Looking…'); const s = cur, r = await ask('solve', s); if (cur !== s) return; if (!r) return out(r === null ? 'There is no sure kill from here any more. Undo first.' : 'This position is too big to solve in time. Undo a step, or see the whole answer.'); helped = true; const i = r.line.findIndex(isPlay); const d = describe(i >= 0 && !s.q.length ? r.line.slice(0, i + 1) : [r.line[0]], s); const tap = i > 0 && !s.q.length ? r.line.slice(0, i).map(m => m.a === 'spawn' ? 'sacrifice Spawn' : `${(s.bf.find(b => b.id === m.id) || {}).n}${m.cr ? ' + ' + (s.bf.find(b => b.id === m.cr) || {}).n : ''} {${m.as}}`).join(', ') : ''; out(`Next: ${d}.${tap ? ` Mana: ${tap}.` : ''}`); };
    $('#h-ans').onclick = showAnswer;
  }
  function showAnswer() {
    helped = true; const states = [{ s: E.hideLibrary(E.make(P)) }]; states[0].s.log = [];
    let s = states[0].s, open = false;
    for (const x of P.line) { // one entry per play, with its mana and choices
      if ((isPlay(x) || x.a === 'mana' || x.a === 'spawn') && !open) { states.push({ s }); open = !isPlay(x); } else if (isPlay(x)) open = false;
      s = E.apply(s, x); states[states.length - 1].s = s;
    }
    const tidy = i => states[i].s.log.slice(states[i - 1].s.log.length), isMana = t => / for \{|^Sacrifice Eldrazi Spawn for/.test(t);
    sheet('The answer', `<ol class="steps">${states.slice(1).map((_, i) => { const l = tidy(i + 1), m = l.filter(isMana), r = l.filter(t => !isMana(t)); return `<li>${esc(r[0])}${m.length ? `<small>Mana: ${esc(m.join('; ').replace(/Survivors' Encampment/g, 'Encampment').replace(/Holdout Settlement/g, 'Holdout'))}</small>` : ''}${r.length > 1 ? `<small>${esc(r.slice(1).join('. '))}</small>` : ''}</li>`; }).join('')}</ol><div class="rowb"><button class="big" id="a-self">Play it myself</button><button class="big go" id="a-step">Step through it</button></div>`);
    $('#a-self').onclick = () => { const h = helped; start(P); helped = h; };
    $('#a-step').onclick = () => { epoch++; busy = false; answer = { states, i: 0 }; hideSheet(); render(); };
  }

  // ---------- events ----------
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-act],[data-zone],[data-id],[data-opp],#ps-close,#b-log,#psheet'); if (!t) return;
    if (t.id === 'psheet') { if (e.target === t) closeSheet(); return; }
    if (t.id !== 'ps-close' && e.composedPath().includes($('#psheet'))) return; // sheet buttons handle themselves (and may already be redrawn)
    if (t.id === 'ps-close') return closeSheet();
    if (!P) return;
    if (t.id === 'b-log') { const s = answer ? answer.states[answer.i].s : cur; return sheet('This turn', s.log.length ? `<ol class="steps">${s.log.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : '<p>Nothing yet.</p>'); }
    const a = t.dataset.act;
    if (a === 'undo') { if (!hist.length) return; done = false; cur = hist.pop().s; render(); if (cur.q.length) question(); }
    else if (a === 'restart') { const h = helped; start(P); helped = h; }
    else if (a === 'attack') pickMany('Attack with', cur.bf.filter(E.canAttack), 0, 'Attack').then(ids => { if (ids) commit([{ a: 'attack', ids }]); });
    else if (a === 'hint') hint();
    else if (a === 'end') finish(false);
    else if (a === 'choice') question();
    else if (a === 'aprev') { answer.i--; render(); } else if (a === 'anext') { answer.i++; render(); }
    else if (a === 'aquit') { start(P); helped = true; }
    else if (t.dataset.zone) tapCard(t.dataset.n, t.dataset.zone);
    else if (t.dataset.id) tapPerm(+t.dataset.id);
    else if (t.dataset.opp) { const o = cur.opp.concat(answer ? answer.states[answer.i].s.opp : []).find(o => o.id === t.dataset.opp); if (o) sheet(o.n, `<p>${o.cr ? `${o.p}/${o.d} creature.${o.fly ? ' Flying.' : ''}${o.reach ? ' Reach.' : ''}${o.dt ? ' Deathtouch.' : ''} ${o.tap ? 'It is tapped, so it cannot block.' : 'It can block.'}` : `${o.art ? 'Artifact.' : 'Enchantment.'}`}</p>`); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#psheet').classList.contains('hidden')) closeSheet(); });
  function route() { if (!DATA) return; const m = location.hash.match(/^#\/p\/([\w-]+)/), p = m && DATA.puzzles.find(p => p.id === m[1]); if (p) start(p); else showList(); }
  window.addEventListener('hashchange', route);
  fetch('puzzles.json').then(r => r.json()).then(d => { DATA = d; route(); }).catch(() => { $('#list').classList.remove('hidden'); $('#plist').innerHTML = '<p>The puzzles did not load. Check your connection and reload.</p>'; });
  window.__pz = { get cur() { return cur; }, get P() { return P; }, get busy() { return busy; } }; // for the browser test
})();
