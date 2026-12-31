/* Max damage quiz. Every number and line in damage.json was proven by puzzle-engine.js when the file was built; this page only asks and shows. */
(function () {
  'use strict';
  const $ = q => document.querySelector(q);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icons = t => esc(t).replace(/\{([WUBRGC])\}/g, '<span class="m m-$1">$1</span>');
  let DATA = null, T = null, picked = new Set();
  const NONE = 'none';

  // ---------- storage: {id: {g: guess, d: [cards picked]}} ----------
  const KEY = 'max-damage-v1';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  let mem = load();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) { /* private mode */ } };

  const good = t => (t.draws || []).filter(d => d.max >= t.oppLife);
  const drawsRight = (t, d) => { const g = good(t).map(x => x.n); return g.length ? d.length === g.length && d.every(n => g.includes(n)) : d.length === 1 && d[0] === NONE; };

  // ---------- sheet ----------
  function sheet(title, html) { $('#ps-title').textContent = title; $('#ps-body').innerHTML = html; $('#psheet').classList.remove('hidden'); $('#ps-body').scrollTop = 0; }
  function closeSheet() { $('#psheet').classList.add('hidden'); }

  // ---------- list ----------
  function showList() {
    T = null; closeSheet(); $('#play').classList.add('hidden'); $('#list').classList.remove('hidden'); document.title = 'Max Damage';
    $('#dlist').innerHTML = DATA.turns.map((t, i) => {
      const a = mem[t.id]; let c = '', s = '';
      if (a) { const off = Math.abs(a.g - t.max), two = t.draws && !a.d; c = off || two || (a.d && !drawsRight(t, a.d)) ? 'part' : 'ok'; s = (off ? `Off by ${off}` : 'Exact') + (t.draws ? `<br>${two ? 'Draws to do' : drawsRight(t, a.d) ? 'Draws right' : 'Draws off'}` : ''); }
      return `<a class="pz" href="#/t/${t.id}"><span class="no">${i + 1}</span><span class="mid"><b>${esc(t.arch)}, turn ${t.turn}</b><span class="sub">${esc(t.deck)} · opponent at ${t.oppLife}</span></span><span class="st ${c}">${s}</span></a>`; }).join('');
    window.scrollTo(0, 0);
  }

  // ---------- board ----------
  const TYPE = { C: 0, S: 1, L: 2 }, card = n => DATA.cards[n] || {};
  const order = (a, b) => (TYPE[card(a).t] ?? 3) - (TYPE[card(b).t] ?? 3) || (a < b ? -1 : a > b ? 1 : 0);
  const shape = n => { const c = card(n); if (c.t === 'L') return 'c-L'; const m = /[BRG]/.exec(c.cost || ''); return m ? 'c-' + m[0] : ''; };
  const group = (l, key) => { const m = new Map(); l.forEach(x => { const k = key(x); m.has(k) ? m.get(k).push(x) : m.set(k, [x]); }); return [...m.values()]; };
  const chip = (n, x, pt) => `<button class="chip ${shape(n)} ${card(n).token ? 'tok' : ''}" data-n="${esc(n)}"><span class="n">${esc(n)}</span>${pt && card(n).t === 'C' ? `<span class="pt">${card(n).p}/${card(n).d}</span>` : ''}${x > 1 ? `<span class="x">×${x}</span>` : ''}</button>`;
  const row = (l, pt) => `<div class="row">${group(l.slice().sort(order), x => x).map(g => chip(g[0], g.length, pt)).join('') || '<span class="empty">none</span>'}</div>`;
  function board(t) {
    const opp = f => `<div class="row">${group(t.opp.map((o, i) => [o, i]).filter(([o]) => f(o)), ([o]) => o.n + !!o.tap).map(g => { const [o, i] = g[0]; return `<button class="chip ${o.tap ? 'tapped' : ''}" data-opp="${i}"><span class="n">${esc(o.n)}</span>${o.cr ? `<span class="pt">${o.p}/${o.d}</span>` : ''}${g.length > 1 ? `<span class="x">×${g.length}</span>` : ''}</button>`; }).join('') || '<span class="empty">none</span>'}</div>`;
    return `<div class="side opp"><div class="stats"><span class="who">OPPONENT</span><span class="life">${t.oppLife}</span></div>
        <div class="zone-label">Creatures</div>${opp(o => o.cr)}${t.opp.some(o => !o.cr) ? `<div class="zone-label">Other permanents</div>${opp(o => !o.cr)}` : ''}</div>
      <div class="said"><div class="last">Your main phase, land drop left.${t.top ? ` You know the top ${t.top.length} cards of your library. The rest are unknown.` : ' Your library is unknown.'}</div></div>
      <div class="side hero"><div class="stats"><span class="who">YOU</span><span class="life">${t.life}</span><span class="pill">Library <b>${t.lib.length + (t.top || []).length}</b></span></div>
        <div class="zone-label">Creatures</div>${row(t.bf.filter(n => card(n).t === 'C'), true)}
        <div class="zone-label">Lands and others</div>${row(t.bf.filter(n => card(n).t !== 'C'))}
        <div class="zone-label">Hand (${t.hand.length})</div>${row(t.hand)}
        ${t.top ? `<div class="zone-label">Top of your library, in this order</div><div class="row">${t.top.map(n => chip(n, 1)).join('')}</div>` : ''}
        <div class="zone-label">Graveyard (${t.gy.length})</div>${row(t.gy)}</div>`;
  }

  // ---------- answers ----------
  const split = p => `<div class="split">${[p.attack && `Attack ${p.attack}`, p.pings && `Gatekeeper pings ${p.pings}`, ...p.giants.map((g, i) => `${p.giants.length > 1 ? ['First', 'Second', 'Third'][i] + ' Giant' : 'Giant'} ${g}`)].filter(Boolean).map(x => `<span>${x}</span>`).join('')}</div>`;
  const steps = l => `<ol class="steps">${l.map(s => `<li>${esc(s.t)}<span class="dmg" aria-label="${s.d} damage so far">${s.d}</span>${s.m ? `<small>${icons(s.m.join(', '))}</small>` : ''}${s.s ? `<small>${icons(s.s.join('. '))}.</small>` : ''}</li>`).join('')}</ol><p class="dimt">The number on the right is the damage dealt so far.</p>`;
  function result(t, a) {
    const off = a.g - t.max, gap = t.max - t.oppLife;
    const head = off === 0 ? `<div class="num exact">${t.max}. Exactly right.</div>` : `<div class="num">The most is ${t.max}.</div><p>You said ${a.g}, which is ${Math.abs(off)} too ${off > 0 ? 'high' : 'low'}.</p>`;
    const life = gap >= 0 ? `The opponent is at ${t.oppLife}, so that is lethal${gap ? ` with ${gap} to spare` : ' exactly'}.` : `The opponent is at ${t.oppLife}, so you are <b>${-gap} short</b>.`;
    return `<section class="res" id="r-max">${head}<p>${life}</p>${split(t.parts)}<p>${esc(t.why)}</p>
      <details><summary>Show the line</summary>${steps(t.steps)}</details>
      <p class="dimt">${t.did ? `In the game you dealt ${t.did} that turn, with help from cards this count treats as unknown. ` : ''}<a style="color:var(--gold)" href="index.html${t.replay}">See this turn in the replay</a></p></section>`;
  }
  function drawAsk(t) {
    return `<section class="res" id="r-draw"><h2>Which draws would finish it?</h2><p>Say you had one more card in hand this turn. Pick every card that gets you to ${t.oppLife}. The number is how many are left in your library.</p>
      <div class="picks">${t.draws.slice().sort((a, b) => order(a.n, b.n)).map(d => `<button class="opt ${picked.has(d.n) ? 'on' : ''}" aria-pressed="${picked.has(d.n)}" data-pick="${esc(d.n)}"><span>${esc(d.n)}</span><small>×${d.copies}</small></button>`).join('')}
      <button class="opt wide ${picked.has(NONE) ? 'on' : ''}" aria-pressed="${picked.has(NONE)}" data-pick="${NONE}"><span>No single card does it</span></button></div>
      <button class="big go" id="d-check" ${picked.size ? '' : 'disabled'}>Check draws</button></section>`;
  }
  function drawResult(t, a) {
    const g = good(t), tot = t.lib.length, n = g.reduce((x, d) => x + d.copies, 0), has = x => a.d.includes(x), right = drawsRight(t, a.d);
    const hit = a.d.filter(x => g.some(d => d.n === x)).length, wrong = a.d.filter(x => x !== NONE && !g.some(d => d.n === x));
    const head = right ? '<div class="num exact">You named them all.</div>'.replace('You named them all.', g.length ? 'You named them all.' : 'Right, none of them.') : `<div class="num">${g.length ? `You found ${hit} of ${g.length}.` : 'None of them do.'}</div>`;
    const odds = g.length ? `<p>${n} of the ${tot} cards left in your library finish it. That is ${Math.round(100 * n / tot)}% for one ${t.top ? 'unknown ' : ''}draw.</p>` : '';
    const line = d => { const ok = d.max >= t.oppLife, y = has(d.n); return `<div class="dr"><b>${esc(d.n)} <small class="dimt">×${d.copies}</small></b><span class="${y === ok ? 'ok' : 'no'}">${y ? (ok ? 'You had it' : 'Not enough') : ok ? 'You left it out' : ''}</span><span>${d.max}</span></div>`; };
    const near = t.draws.filter(d => d.max < t.oppLife && (d.max > t.max || has(d.n))), rest = t.draws.length - g.length - near.length;
    return `<section class="res" id="r-draw"><h2>Draws that finish it</h2>${head}${odds}<p>${esc(t.drawWhy)}</p>
      ${g.length ? `<div>${g.map(line).join('')}</div>` : ''}${near.length ? `<div><p class="dimt">Not enough:</p>${near.map(line).join('')}</div>` : ''}
      <p class="dimt">The number is your new maximum with that card.${rest ? ` The other ${rest} kinds of card left in your library add nothing.` : ''}</p>
      ${g.map(d => `<details><summary>The line with ${esc(d.n)} (${d.max})</summary>${split(d.parts)}${steps(d.steps)}</details>`).join('')}</section>`;
  }

  // ---------- one turn ----------
  function render() {
    const t = T, a = mem[t.id], i = DATA.turns.indexOf(t), next = DATA.turns[i + 1];
    let top = '';
    if (a) {
      top = result(t, a) + (t.draws ? (a.d ? drawResult(t, a) : drawAsk(t)) : '');
      if (!t.draws || a.d) top += `<div class="rowb" style="margin-bottom:12px"><button class="big" id="b-again">Answer again</button><a class="big go" href="${next ? '#/t/' + next.id : '#/'}">${next ? 'Next turn' : 'All turns'}</a></div>`;
      top += '<p class="dimt" style="margin:14px 2px 6px">The position</p>';
    }
    $('#pboard').innerHTML = top + board(t); $('#ask').classList.toggle('hidden', !!a);
  }
  function start(t) {
    T = t; picked = new Set(); closeSheet(); $('#list').classList.add('hidden'); $('#play').classList.remove('hidden'); $('#guess').value = '';
    const i = DATA.turns.indexOf(t); document.title = `${t.arch}, turn ${t.turn} · Max Damage`;
    $('#p-title').textContent = `${i + 1}. ${t.arch}, turn ${t.turn}`; $('#p-sub').textContent = `${t.deck}, opponent at ${t.oppLife}`;
    render(); window.scrollTo(0, 0);
  }
  function cardSheet(n) {
    const c = card(n), tok = { 'Eldrazi Spawn': 'Token. Sacrifice it: add {C}.', Plant: 'Token.', Food: 'Token. {2}, tap, sacrifice: gain 3 life.' };
    sheet(n, c.text !== undefined ? `<div class="ctext"><b><span>${esc(n)}</span><span>${esc(c.cost)}</span></b><span class="dimt">${esc(c.type)} ${esc(c.pt)}</span>\n${esc(c.text)}</div>` : `<div class="ctext">${esc(tok[n] || 'Token.')}</div>`);
  }
  $('#ask').addEventListener('submit', e => {
    e.preventDefault(); const v = $('#guess').value.trim(); if (!/^\d{1,3}$/.test(v)) { $('#guess').focus(); return; }
    $('#guess').blur(); mem[T.id] = { g: +v }; save(); render(); window.scrollTo(0, 0);
  });
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-pick],[data-opp],[data-n],#d-check,#b-again,#ps-close,#psheet'); if (!t) return;
    if (t.id === 'psheet') { if (e.target === t) closeSheet(); return; }
    if (t.id === 'ps-close') return closeSheet();
    if (!T) return;
    if (t.id === 'b-again') { delete mem[T.id]; save(); return start(T); }
    if (t.id === 'd-check') { mem[T.id].d = [...picked]; save(); render(); $('#r-draw').scrollIntoView({ block: 'start' }); window.scrollBy(0, -64); return; }
    if (t.dataset.pick) { const n = t.dataset.pick;
      if (picked.has(n)) picked.delete(n); else { if (n === NONE) picked.clear(); else picked.delete(NONE); picked.add(n); }
      document.querySelectorAll('[data-pick]').forEach(b => { const on = picked.has(b.dataset.pick); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); $('#d-check').disabled = !picked.size; return; }
    if (t.dataset.opp) { const o = T.opp[+t.dataset.opp]; return sheet(o.n, `<p>${o.cr ? `${o.p}/${o.d} creature.${o.fly ? ' Flying.' : ''}${o.reach ? ' Reach.' : ''}${o.dt ? ' Deathtouch.' : ''} ${o.tap ? 'It is tapped, so it cannot block.' : 'It can block.'}` : o.art ? 'Artifact.' : 'Enchantment.'}</p>`); }
    if (t.dataset.n) cardSheet(t.dataset.n);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
  function route() { if (!DATA) return; const m = location.hash.match(/^#\/t\/([\w-]+)/), t = m && DATA.turns.find(t => t.id === m[1]); if (t) start(t); else showList(); }
  window.addEventListener('hashchange', route);
  fetch('damage.json').then(r => r.json()).then(d => { DATA = d; route(); }).catch(() => { $('#list').classList.remove('hidden'); $('#dlist').innerHTML = '<p>The turns did not load. Check your connection and reload.</p>'; });
})();
