/* Lethal puzzle rules engine + solver.
 * One rules core (legal / apply) is used by the page, by the solver and by the tests, so a line the
 * solver finds is always playable on the page. Single turn, sorcery-speed play, opponent can only block.
 * Works in the browser (window.PuzzleEngine), in a Web Worker and in node. */
(function (root) {
  'use strict';

  // ---------- cards ----------
  // t: C creature / L land / S spell / A noncreature artifact. art: also an artifact.
  const CARDS = {
    'Lotleth Giant': { t: 'C', cost: '6B', p: 6, d: 5 },
    'Stinkweed Imp': { t: 'C', cost: '2B', p: 1, d: 2, fly: 1, dredge: 5 },
    'Satyr Wayfinder': { t: 'C', cost: '1G', p: 1, d: 1 },
    'Scrapwork Mutt': { t: 'C', cost: '2', p: 2, d: 1, unearth: '1R', art: 1 },
    'Molten Gatekeeper': { t: 'C', cost: '2R', p: 2, d: 3, unearth: 'R', art: 1 },
    'Town Greeter': { t: 'C', cost: '1G', p: 1, d: 1 },
    'Circle of the Land Druid': { t: 'C', cost: '1G', p: 1, d: 1 },
    'Generous Ent': { t: 'C', cost: '5G', p: 5, d: 7 },
    'Masked Vandal': { t: 'C', cost: '1G', p: 1, d: 3 },
    'Eldrazi Repurposer': { t: 'C', cost: '2G', p: 3, d: 3 },
    'Fang Dragon': { t: 'C', cost: '5RR', p: 6, d: 3, fly: 1, adv: '1R' },
    'Avenging Hunter': { t: 'C', cost: '4G', p: 5, d: 4, trample: 1 },
    'Mesmeric Fiend': { t: 'C', cost: '1B', p: 1, d: 1 },
    'Faerie Macabre': { t: 'C', cost: '1BB', p: 2, d: 2, fly: 1 },
    'Dread Return': { t: 'S', cost: '2BB' },
    'Malevolent Rumble': { t: 'S', cost: '1G' },
    'Winding Way': { t: 'S', cost: '1G' },
    'Rotten Reunion': { t: 'S', cost: 'B', fb: '1B' },
    'Gnaw to the Bone': { t: 'S', cost: '2G', fb: '2G' },
    'Ancient Grudge': { t: 'S', cost: '1R', fb: 'G' },
    'Death Spark': { t: 'S', cost: 'R' },
    'Flaring Pain': { t: 'S', cost: '1R', fb: 'R' },
    'Ray of Revelation': { t: 'S', cost: '1W', fb: 'G' },
    'Forest': { t: 'L', m: 'G', forest: 1, basic: 1 },
    'Swamp': { t: 'L', m: 'B', basic: 1 },
    'Mountain': { t: 'L', m: 'R', basic: 1 },
    'Khalni Garden': { t: 'L', m: 'G', etbTap: 1 },
    'Haunted Mire': { t: 'L', m: 'BG', etbTap: 1, forest: 1 },
    'Wooded Ridgeline': { t: 'L', m: 'RG', etbTap: 1, forest: 1 },
    'Holdout Settlement': { t: 'L', m: '*' },
    "Survivors' Encampment": { t: 'L', m: '*' },
    // tokens
    'Eldrazi Spawn': { t: 'C', p: 0, d: 1, token: 1 },
    'Plant': { t: 'C', p: 0, d: 1, token: 1 },
    'Zombie': { t: 'C', p: 2, d: 2, token: 1, decayed: 1 },
    'Food': { t: 'A', art: 1, token: 1 },
  };
  const NONE = {};
  const C = n => CARDS[n] || NONE;
  const isCr = n => C(n).t === 'C';
  const isLand = n => C(n).t === 'L';
  const isPerm = n => isCr(n) || isLand(n);
  const COLORS = ['W', 'U', 'B', 'R', 'G', 'C'];
  const uniq = a => a.filter((x, i) => a.indexOf(x) === i);
  const costCache = {};
  function parseCost(c) {
    if (costCache[c]) return costCache[c];
    const g = parseInt(c) || 0, pips = c.replace(/\d/g, '').split('');
    return (costCache[c] = { g, pips, total: g + pips.length });
  }

  // ---------- state ----------
  let quiet = false; // the solver switches the play log off
  function clone(s) {
    return { hand: s.hand.slice(), gy: s.gy.slice(), ex: s.ex.slice(), adv: s.adv.slice(), lib: s.lib.slice(), wf: s.wf && Object.assign({}, s.wf),
      bf: s.bf.map(p => Object.assign({}, p)), opp: s.opp, ol: s.ol, ml: s.ml, land: s.land, ph: s.ph,
      pool: Object.assign({}, s.pool), q: s.q.slice(), log: quiet ? null : s.log.slice(), nid: s.nid, seed: s.seed, lost: s.lost, seen: s.seen, top: s.top };
  }
  const say = (s, t) => { if (s.log) s.log.push(t); };
  const isPermCreature = p => isCr(p.n);
  const canAttack = p => isCr(p.n) && !p.tap && (!p.sick || p.ue);
  const poolTotal = s => COLORS.reduce((a, c) => a + (s.pool[c] || 0), 0);
  const gyCreatures = s => s.gy.reduce((a, n) => a + (isCr(n) ? 1 : 0), 0);

  /** Build a state from a puzzle definition. p.top: cards the player knows are on top of the library, in order (p.lib is the rest). */
  function make(p) {
    const top = p.top || [];
    const s = { hand: p.hand.slice(), gy: p.gy.slice(), ex: [], adv: (p.adv || []).slice(), lib: top.concat(p.lib || []), wf: null, bf: [], opp: [], ol: p.oppLife, ml: p.life,
      land: !!p.landPlayed, ph: 'm1', pool: {}, q: [], log: [], nid: 1, seed: p.seed || 12345, lost: false, seen: 0, top: top.length };
    for (const x of p.bf) {
      const o = typeof x === 'string' ? { n: x } : x;
      s.bf.push({ id: s.nid++, n: o.n, tap: !!o.tap, sick: !!o.sick, ue: !!o.ue });
    }
    s.opp = (p.opp || []).map((o, i) => Object.assign({ id: 'o' + i }, o));
    return s;
  }
  /** Same position with the library hidden: every card is a blank, except the ones known to be on top. */
  function hideLibrary(s) {
    const q = clone(s);
    q.log = s.log ? s.log.slice() : [];
    if (s.wf) return q;
    q.wf = {};
    for (const n of s.lib) if (C(n).forest) q.wf[n] = (q.wf[n] || 0) + 1;
    q.lib = s.lib.map((n, i) => i < s.top ? n : '?');
    return q;
  }
  function offTop(s, n) {
    const got = s.lib.splice(0, n);
    s.seen += got.length;
    if (s.wf) for (const k in s.wf) s.wf[k] = Math.max(0, s.wf[k] - got.filter(n => n === '?' || n === k).length); // worst case: unknown ones were all this card
    s.top = Math.max(0, s.top - got.length);
    return got;
  }
  /** keepTop: only shuffle the cards below the known ones (used when a puzzle starts). */
  function shuffle(s, keepTop) {
    const from = keepTop ? s.top : 0;
    if (!keepTop) s.top = 0;
    if (s.wf) { if (!keepTop) s.lib = s.lib.map(() => '?'); return; }
    let x = s.seed >>> 0;
    for (let i = s.lib.length - 1; i > from; i--) {
      x = (x + 0x6D2B79F5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      const j = ((t ^ (t >>> 14)) >>> 0) % (i + 1 - from) + from;
      const a = s.lib[i]; s.lib[i] = s.lib[j]; s.lib[j] = a;
    }
    s.seed = x;
  }
  const rm = (a, n) => { const i = a.indexOf(n); if (i < 0) throw new Error('missing card: ' + n); a.splice(i, 1); };
  const shown = a => a.length ? a.map(n => n === '?' ? 'unknown card' : n).join(', ') : 'nothing';

  function enter(s, n, o) {
    o = o || {};
    const watchers = isCr(n) ? s.bf.filter(p => p.n === 'Molten Gatekeeper').length : 0;
    s.bf.push({ id: s.nid++, n, tap: !!o.tap, sick: true, ue: !!o.ue });
    if (watchers) { s.ol -= watchers; say(s, `Gatekeeper: ${watchers} damage (${n} entered)`); }
    // enters-the-battlefield triggers go on the stack
    if (['Lotleth Giant', 'Satyr Wayfinder', 'Town Greeter', 'Circle of the Land Druid', 'Scrapwork Mutt', 'Generous Ent', 'Masked Vandal',
      'Avenging Hunter', 'Khalni Garden'].includes(n)) s.q.push({ k: 'etb', n });
  }
  /** A permanent dies or is sacrificed. Triggers go on the stack. */
  function leave(s, id) {
    const i = s.bf.findIndex(p => p.id === id); const p = s.bf.splice(i, 1)[0];
    if (C(p.n).token) return p;
    if (p.ue) { s.ex.push(p.n); say(s, `${p.n} is exiled (unearth)`); } else s.gy.push(p.n);
    if (p.n === 'Circle of the Land Druid') s.q.push({ k: 'druidLand' });
    if (p.n === 'Eldrazi Repurposer') s.q.push({ k: 'spawn' });
    return p;
  }

  /** Resolve the stack until a choice is needed or it is empty. */
  function run(s) {
    while (s.q.length) {
      const f = s.q[s.q.length - 1];
      if (f.choice) return s;
      s.q.pop();
      const ask = (o) => s.q.push(Object.assign({ choice: true }, o));
      if (f.k === 'spawn') { say(s, 'Eldrazi Spawn created'); enter(s, 'Eldrazi Spawn'); }
      else if (f.k === 'enter') enter(s, f.n);
      else if (f.k === 'dr') { rm(s.gy, f.n); say(s, `Dread Return puts ${f.n} onto the battlefield`); enter(s, f.n); }
      else if (f.k === 'druidLand') { if (s.gy.some(isLand)) ask({ k: 'druidLand' }); }
      else if (f.k === 'draw') {
        const dr = s.lib.length >= 5 && s.gy.includes('Stinkweed Imp');
        if (dr) ask({ k: 'draw' }); else doDraw(s);
      } else if (f.k === 'etb') {
        const n = f.n;
        if (n === 'Lotleth Giant') { const x = gyCreatures(s); s.ol -= x; say(s, `Lotleth Giant: ${x} damage (${x} creature cards in graveyard)`); }
        else if (n === 'Satyr Wayfinder' || n === 'Town Greeter') reveal(s, n, 'land');
        else if (n === 'Circle of the Land Druid') { if (s.lib.length) ask({ k: 'druidMill' }); }
        else if (n === 'Scrapwork Mutt') { if (s.hand.length) ask({ k: 'mutt' }); }
        else if (n === 'Generous Ent') { s.bf.push({ id: s.nid++, n: 'Food', tap: false, sick: true, ue: false }); say(s, 'Food created'); }
        else if (n === 'Khalni Garden') { say(s, 'Plant created'); enter(s, 'Plant'); }
        else if (n === 'Masked Vandal') { if (s.opp.some(o => o.art || o.ench) && s.gy.some(isCr)) ask({ k: 'vandal' }); }
        else if (n === 'Avenging Hunter') { const b = s.wf ? (s.wf.Forest ? 'Forest' : null) : s.lib.find(x => C(x).basic);
          if (b) { fetchCard(s, b); say(s, `Initiative, Secret Entrance: ${b} to hand`); } }
      }
    }
    return s;
  }
  function fetchCard(s, n) {
    if (s.wf) { s.lib.pop(); s.wf[n]--; shuffle(s); } else { rm(s.lib, n); shuffle(s); }
    s.hand.push(n);
  }
  function doDraw(s) {
    if (!s.lib.length) { s.lost = true; say(s, 'You drew from an empty library and lose'); return; }
    const [c] = offTop(s, 1); s.hand.push(c); say(s, `Draw ${shown([c])}`);
  }
  function reveal(s, src, want) {
    const got = offTop(s, 4);
    say(s, `${src} ${src === 'Town Greeter' ? 'mills' : 'reveals'}: ${shown(got)}`);
    const ok = want === 'land' ? isLand : isPerm;
    if (got.some(ok)) s.q.push({ choice: true, k: 'take', from: got, want, src });
    else s.gy.push(...got);
  }

  // ---------- mana ----------
  /** Ways to pay from the pool only: list of {color: count}. */
  function poolPays(s, cost) {
    const c = parseCost(cost), pool = s.pool, need = {};
    for (const p of c.pips) need[p] = (need[p] || 0) + 1;
    const left = {};
    for (const k of COLORS) { left[k] = (pool[k] || 0) - (need[k] || 0); if (left[k] < 0) return []; }
    const out = [];
    const rec = (i, g, use) => {
      if (i === COLORS.length) { if (g === 0) out.push(use); return; }
      const k = COLORS[i];
      for (let x = Math.min(left[k], g); x >= 0; x--) rec(i + 1, g - x, x || need[k] ? Object.assign({}, use, { [k]: x + (need[k] || 0) }) : use);
    };
    rec(0, c.g, {});
    // prefer spending colourless on generic costs: drop uses that keep C while spending a colour on generic
    const maxC = Math.max(...out.map(u => u.C || 0), 0);
    return out.filter(u => (u.C || 0) === maxC);
  }
  function spend(s, use) {
    for (const k in use) { if ((s.pool[k] || 0) < use[k]) throw new Error('not enough mana'); s.pool[k] -= use[k]; if (!s.pool[k]) delete s.pool[k]; }
  }
  /** Sensible ways to pay a cost with pool + untapped sources: [{mana:[actions], use}] (worse duplicates dropped). */
  function payments(s, cost, exclude) {
    const c = parseCost(cost), tot = c.total;
    const groups = {}; const settle = [];
    for (const p of s.bf) {
      if (p.tap || !isLand(p.n)) continue;
      const m = C(p.n).m;
      if (m === '*') settle.push(p); else (groups[m] = groups[m] || []).push(p);
    }
    const plain = Object.keys(groups).sort();
    const spawns = s.bf.filter(p => p.n === 'Eldrazi Spawn');
    const poolK = COLORS.filter(k => s.pool[k]);
    const m1 = s.ph === 'm1';
    const crs = s.bf.filter(p => isPermCreature(p) && !p.tap);
    const useful = p => m1 && canAttack(p) && C(p.n).p > 0;
    const idle = crs.filter(p => !useful(p)).sort((a, b) => (b.n === 'Eldrazi Spawn') - (a.n === 'Eldrazi Spawn'));
    const att = crs.filter(useful);
    const out = [];
    const counts = new Array(plain.length + poolK.length).fill(0);
    const maxes = plain.map(k => groups[k].length).concat(poolK.map(k => s.pool[k]));
    const colsOf = plain.concat(poolK);
    const rec = (i, used) => {
      if (used > tot) return;
      if (i < counts.length) { for (let x = 0; x <= maxes[i]; x++) { counts[i] = x; rec(i + 1, used + x); } counts[i] = 0; return; }
      const maxAny = Math.min(settle.length, crs.length, tot - used);
      for (let any = 0; any <= maxAny; any++) {
        if (any > c.pips.length) break;
        for (let sc = 0; sc <= Math.min(settle.length - any, tot - used - any); sc++) {
          const sp = tot - used - any - sc;
          if (sp > spawns.length) continue;
          const asg = assign(c.pips, colsOf, counts, any);
          if (!asg) continue;
          for (const extra of combos(att, Math.max(0, any - idle.length))) {
            const tapCr = idle.slice(0, Math.min(any, idle.length)).concat(extra);
            const mana = [], use = {};
            const add = k => { use[k] = (use[k] || 0) + 1; };
            colsOf.forEach((k, j) => {
              for (let x = 0; x < counts[j]; x++) {
                const col = asg.src[j][x] || k[0]; add(col);
                if (j < plain.length) mana.push({ a: 'mana', id: groups[k][x].id, as: col });
              }
            });
            for (let x = 0; x < any; x++) { add(asg.any[x]); mana.push({ a: 'mana', id: settle[x].id, as: asg.any[x], cr: tapCr[x].id }); }
            for (let x = 0; x < sc; x++) { add('C'); mana.push({ a: 'mana', id: settle[any + x].id, as: 'C' }); }
            // a Spawn already tapped (or tapped just now) can still be sacrificed
            const sps = spawns.slice().sort((a, b) => ((b.tap || tapCr.includes(b)) ? 1 : 0) - ((a.tap || tapCr.includes(a)) ? 1 : 0));
            for (let x = 0; x < sp; x++) { add('C'); mana.push({ a: 'spawn', id: sps[x].id }); }
            out.push({ mana, use, r: { lands: counts.slice(), st: any + sc, sp, att: extra.map(p => p.n + p.ue).sort(), idle: tapCr.length - extra.length, spIdle: sps.slice(0, sp).filter(q => !q.tap && !tapCr.includes(q)).length } });
          }
        }
      }
    };
    rec(0, 0);
    // drop payments that use strictly more than another one
    const nPlain = plain.length;
    const left = o => { const l = []; for (let j = 0; j < colsOf.length; j++) for (let x = o.r.lands[j]; x < maxes[j]; x++) l.push((j < nPlain ? 'L' : 'P') + colsOf[j]); return l; };
    const covers = (big, small) => { // every leftover land of `small` matched by an equal or better one in `big`
      if (small.length > big.length) return false;
      const b = big.slice();
      for (const x of small.slice().sort((p, q) => q.length - p.length)) {
        let i = b.indexOf(x);
        if (i < 0 && x[0] === 'L') i = b.findIndex(y => y[0] === 'L' && [...x.slice(1)].every(ch => y.slice(1).includes(ch)));
        if (i < 0) return false; b.splice(i, 1);
      }
      return true;
    };
    const L = out.map(left);
    const sub = (a, b) => { const t = b.slice(); return a.every(x => { const i = t.indexOf(x); if (i < 0) return false; t.splice(i, 1); return true; }); };
    const dom = (i, j) => { const a = out[i].r, b = out[j].r;
      return a.st <= b.st && a.sp <= b.sp && a.idle + a.spIdle <= b.idle + b.spIdle && sub(a.att, b.att) && covers(L[i], L[j]); };
    return out.filter((o, j) => !out.some((q, i) => i !== j && dom(i, j) && (!dom(j, i) || i < j)));
  }
  function combos(list, k) {
    if (!k) return [[]];
    if (list.length < k) return [];
    const res = [], seen = new Set();
    const rec = (i, cur) => { if (cur.length === k) { const key = cur.map(p => p.n + p.ue).sort().join(); if (!seen.has(key)) { seen.add(key); res.push(cur.slice()); } return; }
      for (let j = i; j < list.length; j++) { cur.push(list[j]); rec(j + 1, cur); cur.pop(); } };
    rec(0, []); return res;
  }
  /** Assign coloured pips to chosen sources. Returns {src:[[colour per unit]], any:[colours]} or null. */
  function assign(pips, cols, counts, nAny) {
    const src = cols.map(() => []), any = [];
    const rec = i => {
      if (i === pips.length) return any.length === nAny;
      const c = pips[i];
      for (let j = 0; j < cols.length; j++) if (src[j].length < counts[j] && cols[j].includes(c)) { src[j].push(c); if (rec(i + 1)) return true; src[j].pop(); }
      if (any.length < nAny) { any.push(c); if (rec(i + 1)) return true; any.pop(); }
      return false;
    };
    return rec(0) ? { src, any } : null;
  }

  // ---------- legal actions ----------
  /** Things that could be cast/activated now, ignoring mana: [{a, n, from, cost, ...}] */
  function plays(s) {
    if (s.q.length || s.lost || (s.ph !== 'm1' && s.ph !== 'm2')) return [];
    const out = [];
    for (const n of uniq(s.hand)) {
      const c = C(n);
      if (c.t === 'L') { if (!s.land) out.push({ a: 'land', n }); continue; }
      if (!c.t) continue;
      if (c.t === 'C') out.push({ a: 'cast', n, from: 'hand', cost: c.cost });
      if (n === 'Generous Ent') out.push({ a: 'cycle', n, cost: '1' });
      if (n === 'Faerie Macabre') out.push({ a: 'macabre', n });
      if (n === 'Fang Dragon') out.push({ a: 'sweep', n, cost: c.adv });
      if (c.t === 'S') spell(n, 'hand', c.cost);
    }
    for (const n of uniq(s.adv)) out.push({ a: 'cast', n, from: 'adv', cost: C(n).cost });
    for (const n of uniq(s.gy)) {
      const c = C(n);
      if (c.unearth) out.push({ a: 'unearth', n, cost: c.unearth });
      if (c.fb) spell(n, 'gy', c.fb);
      if (n === 'Dread Return' && s.gy.some(isCr) && s.bf.filter(isPermCreature).length >= 3) out.push({ a: 'cast', n, from: 'gy', cost: '', sac: 3, targets: uniq(s.gy.filter(isCr)) });
    }
    return out;
    function spell(n, from, cost) {
      const o = { a: 'cast', n, from, cost };
      if (n === 'Dread Return') { o.targets = uniq(s.gy.filter(isCr)); if (!o.targets.length) return; }
      if (n === 'Ancient Grudge') { o.permTargets = s.opp.filter(x => x.art).map(x => x.id).concat(s.bf.filter(p => C(p.n).art).map(p => p.id)); if (!o.permTargets.length) return; }
      if (n === 'Ray of Revelation') { o.permTargets = s.opp.filter(x => x.ench).map(x => x.id); if (!o.permTargets.length) return; }
      if (n === 'Death Spark') o.permTargets = ['face'].concat(s.opp.filter(x => x.cr).map(x => x.id), s.bf.filter(isPermCreature).map(p => p.id));
      out.push(o);
    }
  }
  /** Options for the pending choice. */
  function choices(s) {
    const f = s.q[s.q.length - 1]; if (!f) return [];
    if (f.k === 'take') return uniq(f.from.filter(f.want === 'land' ? isLand : isPerm)).map(n => ({ a: 'pick', n })).concat([{ a: 'pick', n: null }]);
    if (f.k === 'druidMill') return [{ a: 'pick', n: true }, { a: 'pick', n: false }];
    if (f.k === 'druidLand') return uniq(s.gy.filter(isLand)).map(n => ({ a: 'pick', n }));
    if (f.k === 'mutt') return uniq(s.hand).map(n => ({ a: 'pick', n })).concat([{ a: 'pick', n: null }]);
    if (f.k === 'draw') return [{ a: 'pick', n: null }, { a: 'pick', n: 'Stinkweed Imp' }];
    if (f.k === 'way') return [{ a: 'pick', n: 'creature' }, { a: 'pick', n: 'land' }];
    if (f.k === 'vandal') { const r = [{ a: 'pick', n: null }];
      for (const n of uniq(s.gy.filter(isCr))) for (const o of s.opp.filter(o => o.art || o.ench)) r.push({ a: 'pick', n, tgt: o.id }); return r; }
    return [];
  }

  // ---------- applying an action ----------
  function apply(s0, x) {
    const s = clone(s0);
    act(s, x);
    return s;
  }
  function act(s, x) {
    const need = (ok, why) => { if (!ok) throw new Error('illegal: ' + (why || JSON.stringify(x))); };
    need(!s.lost, 'you already lost');
    if (x.a === 'pick') { const f = s.q.pop(); need(f && f.choice, 'no choice pending'); pick(s, f, x, need); return run(s); }
    need(!s.q.length || x.a === 'block', 'a choice is pending');
    if (x.a === 'mana') {
      const p = s.bf.find(p => p.id === x.id); need(p && !p.tap && isLand(p.n), 'land is tapped'); const m = C(p.n).m;
      if (m === '*') {
        if (x.cr) { const q = s.bf.find(q => q.id === x.cr); need(q && !q.tap && isPermCreature(q), 'creature is tapped'); need(COLORS.includes(x.as) && x.as !== 'C'); q.tap = true; say(s, `${p.n}: tap ${q.n} for {${x.as}}`); }
        else { need(x.as === 'C', 'needs a creature to tap'); say(s, `${p.n} for {C}`); }
      } else { need(m.includes(x.as), 'wrong colour'); say(s, `${p.n} for {${x.as}}`); }
      p.tap = true; s.pool[x.as] = (s.pool[x.as] || 0) + 1; return s;
    }
    if (x.a === 'spawn') { const p = s.bf.find(p => p.id === x.id); need(p && p.n === 'Eldrazi Spawn'); s.bf.splice(s.bf.indexOf(p), 1); s.pool.C = (s.pool.C || 0) + 1; say(s, 'Sacrifice Eldrazi Spawn for {C}'); return s; }
    if (x.a === 'attack') {
      need(s.ph === 'm1'); const ids = x.ids; const as = ids.map(id => s.bf.find(p => p.id === id)); need(as.every(p => p && canAttack(p)), 'cannot attack');
      s.pool = {};
      for (const p of as) p.tap = true;
      say(s, as.length ? `Attack with ${as.map(p => p.n).join(', ')}` : 'No attack');
      s.ph = 'co'; s.q.push({ choice: true, k: 'blocks', ids });
      if (!blockOptions(s).some(m => m.length)) { act(s, { a: 'block', m: [] }); }
      return s;
    }
    if (x.a === 'block') { const f = s.q.pop(); need(f && f.k === 'blocks'); combat(s, f.ids, x.m); return run(s); }
    need(s.ph === 'm1' || s.ph === 'm2', 'main phase only');
    if (x.a === 'land') {
      need(!s.land && isLand(x.n), 'land already played'); rm(s.hand, x.n); s.land = true; say(s, `Play ${x.n}${C(x.n).etbTap ? ' (tapped)' : ''}`);
      enter(s, x.n, { tap: C(x.n).etbTap }); return run(s);
    }
    if (x.a === 'macabre') { rm(s.hand, 'Faerie Macabre'); s.gy.push('Faerie Macabre'); say(s, 'Discard Faerie Macabre (exile no cards)'); return s; }
    const play = plays(s).find(p => p.a === x.a && p.n === x.n && (p.from || '') === (x.from || '')); need(play);
    const uses = poolPays(s, play.cost || ''); const useKey = u => COLORS.map(k => (u && u[k]) || 0).join();
    if (play.cost) { need(uses.length, 'not enough mana'); if (x.use) { const c = parseCost(play.cost); need(COLORS.reduce((a, k) => a + (x.use[k] || 0), 0) === c.total && c.pips.every(p => (x.use[p] || 0) >= c.pips.filter(q => q === p).length), 'bad payment'); } spend(s, x.use || uses[0]); }
    if (x.a === 'cycle') { rm(s.hand, x.n); s.gy.push(x.n); const n = x.find; need(!n || C(n).forest);
      if (n) { need(s.wf ? s.wf[n] > 0 : s.lib.includes(n), 'not in library'); fetchCard(s, n); } else shuffle(s);
      say(s, `Forestcycle Generous Ent: ${n || 'find nothing'}`); return s; }
    if (x.a === 'sweep') { rm(s.hand, x.n); s.adv.push(x.n); say(s, 'Cast Forktail Sweep: 1 damage to each creature the opponent controls'); s.opp = s.opp.filter(o => !(o.cr && o.d <= 1)).map(o => o.cr ? Object.assign({}, o, { d: o.d - 1 }) : o); return s; }
    if (x.a === 'unearth') { rm(s.gy, x.n); say(s, `Unearth ${x.n}`); enter(s, x.n, { ue: true }); return run(s); }
    // casting
    const zone = x.from === 'gy' ? s.gy : x.from === 'adv' ? s.adv : s.hand; rm(zone, x.n);
    const fb = x.from === 'gy';
    if (isCr(x.n)) {
      say(s, `Cast ${x.n}`);
      s.q.push({ k: 'enter', n: x.n });
      if (x.n === 'Eldrazi Repurposer') s.q.push({ k: 'spawn' }); // cast trigger resolves first
      return run(s);
    }
    if (x.n === 'Dread Return') {
      need(play.targets.includes(x.tgt), 'bad target');
      s.q.push({ k: 'dr', n: x.tgt });
      if (fb) {
        need(x.sacs && x.sacs.length === 3 && new Set(x.sacs).size === 3 && x.sacs.every(id => s.bf.some(p => p.id === id && isPermCreature(p))), 'sacrifice three creatures');
        const names = x.sacs.map(id => s.bf.find(p => p.id === id).n);
        say(s, `Flashback Dread Return on ${x.tgt}, sacrificing ${names.join(', ')}`);
        s.ex.push(x.n);
        for (const id of x.sacs) leave(s, id);
      } else { say(s, `Cast Dread Return on ${x.tgt}`); s.gy.push(x.n); }
      return run(s);
    }
    say(s, `${fb ? 'Flashback' : 'Cast'} ${x.n}`);
    (fb ? s.ex : s.gy).push(x.n);
    if (x.n === 'Malevolent Rumble') { s.q.push({ k: 'spawn' }); s.gy.pop(); reveal(s, x.n, 'perm'); s.gy.push(x.n); }
    else if (x.n === 'Winding Way') s.q.push({ choice: true, k: 'way' });
    else if (x.n === 'Rotten Reunion') { say(s, 'Zombie created'); enter(s, 'Zombie'); }
    else if (x.n === 'Gnaw to the Bone') { const g = 2 * gyCreatures(s); s.ml += g; say(s, `Gain ${g} life`); }
    else if (x.n === 'Ancient Grudge' || x.n === 'Ray of Revelation' || x.n === 'Death Spark') {
      need(play.permTargets.includes(x.tgt), 'bad target');
      if (x.tgt === 'face') { s.ol -= 1; say(s, 'Death Spark: 1 damage'); }
      else if (typeof x.tgt === 'string') { const o = s.opp.find(o => o.id === x.tgt);
        if (x.n === 'Death Spark' && o.d > 1) s.opp = s.opp.map(q => q === o ? Object.assign({}, o, { d: o.d - 1 }) : q); else { s.opp = s.opp.filter(q => q !== o); say(s, `${o.n} is destroyed`); } }
      else { const p = s.bf.find(p => p.id === x.tgt); if (x.n !== 'Death Spark' || C(p.n).d <= 1) { say(s, `${p.n} is destroyed`); leave(s, p.id); } }
    }
    return run(s);
  }
  function pick(s, f, x, need) {
    const n = x.n;
    if (f.k === 'take') {
      const rest = f.from.slice();
      if (n) { need(rest.includes(n) && (f.want === 'land' ? isLand(n) : isPerm(n))); rm(rest, n); s.hand.push(n); }
      s.gy.push(...rest); say(s, n ? `Take ${n}` : 'Take nothing');
    } else if (f.k === 'druidMill') { if (n) { const g = offTop(s, 4); s.gy.push(...g); say(s, `Druid mills: ${shown(g)}`); } else say(s, 'Druid: no mill'); }
    else if (f.k === 'druidLand') { need(isLand(n)); rm(s.gy, n); s.hand.push(n); say(s, `Druid died: ${n} back to hand`); }
    else if (f.k === 'mutt') { if (n) { rm(s.hand, n); s.gy.push(n); say(s, `Mutt: discard ${shown([n])}`); s.q.push({ k: 'draw' }); } else say(s, 'Mutt: no discard'); }
    else if (f.k === 'draw') { if (n) { need(s.lib.length >= 5); rm(s.gy, n); const g = offTop(s, 5); s.gy.push(...g); s.hand.push(n); say(s, `Dredge ${n}, milling ${shown(g)}`); } else doDraw(s); }
    else if (f.k === 'way') { const g = offTop(s, 4), ok = n === 'land' ? isLand : isCr; s.hand.push(...g.filter(ok)); s.gy.push(...g.filter(c => !ok(c))); say(s, `Winding Way (${n}) reveals: ${shown(g)}`); }
    else if (f.k === 'vandal') { if (n) { const o = s.opp.find(o => o.id === x.tgt); need(o && isCr(n)); rm(s.gy, n); s.ex.push(n); s.opp = s.opp.filter(q => q !== o); say(s, `Vandal: exile ${n}, then ${o.n}`); } else say(s, 'Vandal: exile nothing'); }
  }

  // ---------- combat ----------
  const canBlock = (o, a) => o.cr && !o.tap && !o.noblock && (!C(a.n).fly || o.fly || o.reach) && !(o.flyonly && !C(a.n).fly);
  /** All block assignments: [[blockerId, attackerId], ...], most damage stopped first. */
  function blockOptions(s) {
    const f = s.q[s.q.length - 1], as = f.ids.map(id => s.bf.find(p => p.id === id));
    const bl = s.opp.filter(o => as.some(a => canBlock(o, a)));
    const out = [], seen = new Set();
    const rec = (i, m) => {
      if (i === bl.length) {
        const k = as.map(a => a.n + a.ue + ':' + m.filter(z => z[1] === a.id).map(z => { const o = s.opp.find(o => o.id === z[0]); return o.p + '/' + o.d + (o.dt ? 'd' : ''); }).sort().join('+')).sort().join('|');
        if (!seen.has(k)) { seen.add(k); out.push(m.slice()); } return;
      }
      rec(i + 1, m);
      for (const a of as) if (canBlock(bl[i], a)) { m.push([bl[i].id, a.id]); rec(i + 1, m); m.pop(); }
    };
    rec(0, []);
    const stop = m => as.filter(a => m.some(z => z[1] === a.id)).reduce((t, a) => t + C(a.n).p, 0);
    return out.sort((a, b) => stop(b) - stop(a) || a.length - b.length);
  }
  function combat(s, ids, m) {
    let dmg = 0; const dead = [], deadOpp = new Set();
    for (const id of ids) {
      const a = s.bf.find(p => p.id === id), c = C(a.n), bs = m.filter(z => z[1] === id).map(z => s.opp.find(o => o.id === z[0]));
      if (bs.some(b => !canBlock(b, a))) throw new Error('illegal block');
      if (!bs.length) { dmg += c.p; continue; }
      say(s, `${bs.map(b => b.n).join(' and ')} blocks ${a.n}`);
      if (c.trample) dmg += Math.max(0, c.p - bs.reduce((t, b) => t + b.d, 0));
      if (bs.reduce((t, b) => t + b.p, 0) >= c.d || bs.some(b => b.dt && b.p > 0)) dead.push(id);
      let left = c.p; for (const b of bs) if (left >= b.d || (a.n === 'Stinkweed Imp' && left > 0)) { deadOpp.add(b.id); left -= b.d; }
    }
    s.ol -= dmg; if (ids.length) say(s, `Combat: ${dmg} damage`);
    if (s.ol > 0) {
      for (const id of dead) { say(s, `${s.bf.find(p => p.id === id).n} dies`); leave(s, id); }
      s.opp = s.opp.filter(o => !deadOpp.has(o.id));
      for (const id of ids) { const z = s.bf.find(p => p.id === id); if (z && C(z.n).decayed) { leave(s, id); say(s, 'Zombie is sacrificed (decayed)'); } }
    }
    s.ph = 'm2';
  }

  // ---------- solver ----------
  function key(s) {
    const cnt = a => a.slice().sort().join(',');
    let noise = 0; const g = [];
    for (const n of s.gy) if (isCr(n) || n === 'Dread Return' || C(n).fb || isLand(n)) g.push(n); else noise++;
    return [cnt(s.hand), g.sort().join(','), s.bf.map(p => p.n + (p.tap ? 1 : 0) + (p.sick && !p.ue ? 1 : 0) + (p.ue ? 1 : 0)).sort().join(','), s.adv.join(), s.land ? 1 : 0, s.ph,
      COLORS.map(k => s.pool[k] || 0).join(''), s.wf ? s.lib.length + JSON.stringify(s.wf) + s.lib.slice(0, s.top).join(',') : s.lib.join(','), s.opp.map(o => o.n + o.d).join(), s.q.map(f => f.k + (f.n || '') + (f.from || '') + (f.ids || '')).join()].join('|');
  }
  function Solver(ms) { this.memo = new Map(); this.nodes = 0; this.end = Date.now() + (ms || 5000); }
  /** Moves worth trying: [{steps:[actions], s:nextState}]. Player's side only. */
  Solver.prototype.moves = function (s) {
    const out = [], seen = new Set();
    const go = (steps) => {
      const t = clone(s);
      for (const x of steps) act(t, x);
      if (t.lost && t.ol > 0) return;
      const k = key(t) + '#' + t.ol; if (seen.has(k)) return; seen.add(k); out.push({ steps, s: t });
    };
    if (s.q.length) {
      const f = s.q[s.q.length - 1]; let cs = choices(s);
      if (f.k === 'druidMill' && s.wf && !s.top) cs = [cs[1]]; // blanks only
      if (f.k === 'draw' && s.wf) cs = cs.filter(c => c.n || s.lib.length);
      for (const c of cs) go([c]);
      return out;
    }
    const pl = plays(s), wild = !!s.wf, blank = wild && !s.top;
    const cols = uniq(s.hand.concat(s.gy, s.adv).flatMap(n => [C(n).cost, C(n).unearth, C(n).fb].filter(Boolean).flatMap(c => parseCost(c).pips)).concat(['B', 'R', 'G'])).filter(c => 'BRG'.includes(c));
    for (const p of pl) {
      if (p.a === 'land') { go([p]); continue; }
      if (p.a === 'macabre') { go([p]); continue; }
      if (p.n === 'Gnaw to the Bone' || p.n === 'Flaring Pain' || p.n === 'Ray of Revelation' || (p.n === 'Winding Way' && blank)) continue;
      if (p.a === 'sweep' && !s.opp.some(o => o.cr && !o.tap)) continue;
      const base = { a: p.a, n: p.n, from: p.from };
      if (p.sac) {
        const crs = s.bf.filter(isPermCreature).sort((a, b) => (b.tap - a.tap) || ((b.sick && !b.ue) - (a.sick && !a.ue)));
        const settle = s.bf.filter(q => C(q.n).m === '*' && !q.tap);
        for (const set of combos(crs, 3)) {
          const un = set.filter(q => !q.tap);
          for (let k = 0; k <= Math.min(un.length, settle.length); k++) { // float mana from creatures about to be sacrificed
            const rec = (i, cur) => {
              if (i === k) { for (const t of p.targets) go(cur.concat([Object.assign({}, base, { tgt: t, sacs: set.map(q => q.id) })])); return; }
              for (const c of cols) { const last = cur.length ? cur[cur.length - 1].as : ''; if (c < last) continue; rec(i + 1, cur.concat([{ a: 'mana', id: settle[i].id, as: c, cr: un[i].id }])); }
            };
            rec(0, []);
          }
        }
        continue;
      }
      for (const pay of payments(s, p.cost).flatMap(q => floats(s, q, cols))) {
        const w = Object.assign({}, base, { use: pay.use });
        if (p.a === 'cycle') { const fs = wild ? Object.keys(s.wf).filter(n => s.wf[n] > 0) : uniq(s.lib.filter(n => C(n).forest)); for (const n of fs.length ? fs : [null]) go(pay.mana.concat([Object.assign({ find: n }, w)])); }
        else if (p.targets) for (const t of p.targets) go(pay.mana.concat([Object.assign({ tgt: t }, w)]));
        else if (p.permTargets) for (const t of p.permTargets) { if (pay.mana.some(m => m.id === t && m.a === 'spawn')) continue; const o = s.bf.find(q => q.id === t); if (o && !isCr(o.n)) continue; go(pay.mana.concat([Object.assign({ tgt: t }, w)])); }
        else go(pay.mana.concat([w]));
      }
    }
    if (s.ph === 'm1') {
      const at = s.bf.filter(p => canAttack(p) && C(p.n).p > 0).sort((a, b) => C(a.n).p - C(b.n).p);
      if (at.length) {
        if (!s.opp.some(o => o.cr && !o.tap)) {
          const st = s.bf.filter(q => C(q.n).m === '*' && !q.tap).length + (!s.land && s.hand.some(n => C(n).m === '*') ? 1 : 0);
          for (let h = 0; h <= Math.min(st, at.length - 1); h++) go([{ a: 'attack', ids: at.slice(h).map(p => p.id) }]);
        } else {
          const sets = []; for (let k = at.length; k >= 1; k--) sets.push(...combos(at, k));
          for (const set of sets) go([{ a: 'attack', ids: set.map(p => p.id) }]);
        }
      }
    }
    return out;
  };
  /** The same payment, plus versions where a Spawn about to be sacrificed for mana is first tapped for coloured mana that floats. */
  function floats(s, pay, cols) {
    const used = new Set(pay.mana.flatMap(m => m.a === 'mana' ? [m.id, m.cr] : []));
    const sp = pay.mana.filter(m => m.a === 'spawn' && !used.has(m.id) && !s.bf.find(b => b.id === m.id).tap);
    const land = s.bf.filter(q => C(q.n).m === '*' && !q.tap && !used.has(q.id));
    const out = [pay];
    const rec = (i, cur) => {
      if (i) out.push(Object.assign({}, pay, { mana: cur.concat(pay.mana) }));
      if (i < Math.min(sp.length, land.length)) for (const c of cols) if (!i || c >= cur[i - 1].as) rec(i + 1, cur.concat([{ a: 'mana', id: land[i].id, as: c, cr: sp[i].id }]));
    };
    rec(0, []); return out;
  }
  /** Can this position force a win? Boolean; throws 'timeout' when out of time. */
  Solver.prototype.win = function (s) {
    if (s.ol <= 0) return true;
    if (s.lost || s.ph === 'end') return false;
    const k = key(s), h = this.memo.get(k);
    if (h) { if (s.ol <= h[0]) return true; if (s.ol >= h[1]) return false; }
    if ((++this.nodes & 255) === 0 && Date.now() > this.end) throw new Error('timeout');
    let r;
    const f = s.q[s.q.length - 1];
    if (f && f.k === 'blocks') r = blockOptions(s).every(m => { const t = clone(s); act(t, { a: 'block', m }); return this.win(t); });
    else r = bound(s) >= s.ol && this.moves(s).sort((a, b) => a.s.ol - b.s.ol).some(m => this.win(m.s));
    const g = this.memo.get(k) || [0, 1e9];
    if (r) g[0] = Math.max(g[0], s.ol); else g[1] = Math.min(g[1], s.ol);
    this.memo.set(k, g);
    return r;
  };
  /** Cheap upper bound on damage still possible with a hidden library. */
  function bound(s) {
    if (!s.wf || s.q.length) return 1e9; // cards and triggers waiting on a choice are in no zone, so do not guess
    if (s.top) { const t = clone(s); t.top = 0; const k = t.lib.splice(0, s.top); t.hand.push(...k); return bound(t) + 2 * k.length * (1 + s.gy.length); } // known cards may all be used
    const all = n => s.hand.filter(x => x === n).length + s.gy.filter(x => x === n).length + s.bf.filter(p => p.n === n).length + s.adv.filter(x => x === n).length;
    let mana = COLORS.reduce((a, c) => a + (s.pool[c] || 0), 0) + (s.land ? 0 : 1);
    let att = 0;
    for (const p of s.bf) { if (isLand(p.n) && !p.tap) mana++; if (p.n === 'Eldrazi Spawn') mana++; if (s.ph === 'm1' && canAttack(p)) att += C(p.n).p; }
    const has = n => s.hand.includes(n);
    mana += s.hand.filter(n => n === 'Malevolent Rumble' || n === 'Eldrazi Repurposer').length + all('Eldrazi Repurposer') + 2 * s.gy.concat(s.hand).filter(n => n === 'Dread Return').length;
    // creatures that could end up in the graveyard
    const cr = s.gy.concat(s.hand).filter(isCr).length + s.bf.filter(p => isCr(p.n) && !C(p.n).token && !p.ue).length;
    const drGy = s.gy.filter(n => n === 'Dread Return').length + s.hand.filter(n => n === 'Dread Return').length;
    const giants = Math.min(drGy * 2 + (has('Lotleth Giant') && mana >= 7 ? 1 : 0), all('Lotleth Giant') ? 99 : 0);
    let ue = 0; if (s.ph === 'm1') ue = 2 * Math.min(mana, s.gy.concat(s.hand).filter(n => C(n).unearth).length + s.bf.filter(p => C(p.n).unearth && !p.ue).length);
    const gk = all('Molten Gatekeeper');
    const enters = mana + drGy * 2 + 2 * (s.hand.length + all('Eldrazi Repurposer')) ;
    const spark = s.hand.filter(n => n === 'Death Spark').length;
    return att + ue + giants * cr + gk * enters + spark;
  }
  /** Shortest winning line vs best blocks, as [{steps, s}], or null. */
  Solver.prototype.line = function (s, max) {
    if (!this.win(s)) return null;
    const self = this;
    for (let d = 1; d <= (max || 14); d++) { const memo = new Map(); const r = rec(s, d, memo); if (r) return r; }
    return null;
    function rec(t, d, memo) {
      if (t.ol <= 0) return [];
      if (d === 0 || t.lost) return null;
      const f = t.q[t.q.length - 1];
      if (f && f.k === 'blocks') { // every block must lose; show the one that lasts longest
        let worst = null;
        for (const m of blockOptions(t)) { const n = clone(t); act(n, { a: 'block', m }); const r = rec(n, d, memo); if (!r) return null; if (!worst || r.length > worst.length) worst = [{ steps: [{ a: 'block', m }], s: n }].concat(r); }
        return worst;
      }
      const k = key(t) + '#' + t.ol; if ((memo.get(k) || 0) >= d) return null;
      if (Date.now() > self.end) throw new Error('timeout');
      for (const m of self.moves(t).sort((a, b) => a.s.ol - b.s.ol)) {
        const cost = t.q.length ? 0 : 1; // answering a trigger is part of the same play
        const h = self.memo.get(key(m.s)); if (m.s.ol > 0 && h && m.s.ol >= h[1]) continue;
        const r = rec(m.s, d - cost, memo); if (r) return [m].concat(r);
      }
      memo.set(k, d); return null;
    }
  };
  const silent = fn => { const was = quiet; quiet = true; try { return fn(); } finally { quiet = was; } };
  /** Is lethal guaranteed from here whatever the library holds? true / false / null (ran out of time). */
  function guaranteed(s, ms) {
    return silent(() => { const sv = new Solver(ms); try { return sv.win(hideLibrary(s)); } catch (e) { if (e.message === 'timeout') return null; throw e; } });
  }
  function solve(s, ms) {
    return silent(() => { const sv = new Solver(ms); try { const l = sv.line(hideLibrary(s)); return l && { line: l.flatMap(m => m.steps), plays: l, nodes: sv.nodes }; } catch (e) { if (e.message === 'timeout') return undefined; throw e; } });
  }
  /** Most damage that can be forced this turn, not capped by the opponent's life, against every block. {max, line, plays}, or null when the
   * search ran out of time. Proven: the search finds max and shows that max + 1 is impossible. */
  function maximum(s, ms) {
    return silent(() => { const sv = new Solver(ms), h = hideLibrary(s); let n = 0;
      try { for (;;) { const t = clone(h); t.ol = n + 1; if (!sv.win(t)) break; n++; }
        if (!n) return { max: 0, line: [], plays: [] };
        const t = clone(h); t.ol = n; const l = sv.line(t, 20); return l && { max: n, line: l.flatMap(m => m.steps), plays: l }; }
      catch (e) { if (e.message === 'timeout') return null; throw e; } });
  }
  /** The opponent's best block: one that survives if there is one, else the one stopping the most damage. */
  function bestBlock(s, ms) {
    return silent(() => {
      const h = hideLibrary(s), opts = blockOptions(h), sv = new Solver(ms || 3000);
      try { for (const m of opts) { const t = clone(h); act(t, { a: 'block', m }); if (!sv.win(t)) return m; } } catch (e) { if (e.message !== 'timeout') throw e; }
      return opts[0];
    });
  }

  /** Looks back over an attempt. states[i] is the position before acts[i] (a list of actions).
   * sure: the kill needed nothing from the library. slip: index of the last position that was still a sure kill (-1 if unknown). */
  function judge(states, acts, won) {
    if (won) {
      const blank = silent(() => { try { let s = hideLibrary(states[0]); for (const l of acts) for (const x of l) { if (s.ol <= 0) break; s = apply(s, x); } return s.ol <= 0; } catch (e) { return false; } });
      if (blank) return { sure: true, slip: -1 };
    }
    const end = Date.now() + 12000;
    let known = true;
    for (let i = states.length - 1; i >= 0; i--) {
      const g = Date.now() < end ? guaranteed(states[i], 3000) : null;
      if (g === true) return { sure: won && known && i === states.length - 1, slip: i };
      if (g === null) known = false;
    }
    return { sure: false, slip: -1 };
  }

  const api = { judge, maximum, CARDS, COLORS, make, hideLibrary, clone, plays, choices, payments, poolPays, poolTotal, apply, canAttack, blockOptions, bestBlock, gyCreatures, guaranteed, solve, Solver, isCreature: isCr, isLand, parseCost, shuffle, silent };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PuzzleEngine = api;
})(typeof self !== 'undefined' ? self : globalThis);
