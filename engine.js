/* Replay engine: turns a playtest-app / MTGO-export game log into a list of
 * steps, each with a full board snapshot. Zone logic follows the playtest
 * app's "resume from log" reconstruction, extended for MTGO exporter lines.
 * Works in the browser (window.ReplayEngine) and in node (module.exports). */
(function (root) {
  'use strict';

  const PHASES = { uk: 'Upkeep', dr: 'Draw', m1: 'Main 1', co: 'Combat', m2: 'Main 2', et: 'End step' };

  // ---------- parsing ----------
  function parseHand(str) {
    str = (str || '').trim();
    if (!str || /hidden/i.test(str)) return null;
    return str.split(/,\s*/).flatMap(p => {
      const m = p.match(/^(\d+)x\s+(.+)/);
      return m ? Array(parseInt(m[1])).fill(m[2].trim()) : [p.trim()];
    }).filter(Boolean);
  }

  // log format v18/v19 (2026-12-26): map the new markup back to the older shape the parser reads
  // (same rules as game_logs/tools/library_count.py normalize_v18)
  function normalizeV18(text) {
    if (!/^--T\d+-[HO]--/m.test(text)) return text;
    return text.replace(/\r\n/g, '\n')
      .replace(/^--T(\d+)-H--[ \t]*$/gm, '--T$1--')
      .replace(/^--T\d+-O--[ \t]*$/gm, '--Opp--')
      .replace(/^\[Cards [^\n]*\n?/gm, '')
      .replace(/ \[hand \d+ \/ lib \d+\]/g, '')
      .replace(/ \[paid [^\]]*\]/g, '')
      .replace(/\[(?:rewind[^\]]*|advice for Opp)\](?:, | \/\/ |$)/gm, '')
      .replace(/(, |(?<=: ))tap [^,\/\n]+?(?=, | \/\/|$)/gm, '')
      .replace(/(?<=: ), /g, '')
      .replace(/ \/\/(?: \/\/)+/g, ' //');
  }
  function parseGame(text) {
    text = normalizeV18(text);
    const lines = text.split(/\r?\n/);
    const g = { header: lines[0] || '', sections: [], heroHand: [], oppHand: null,
      heroMulls: 0, oppMulls: 0, seedH: null, seedO: null, end: '', grades: '', problems: '', notes: '' };
    const h = g.header.split('|').map(s => s.trim());
    g.gameNo = h[0]; g.opp = (h[1] || '').replace(/^vs\s+/, '').replace(/^\[[\d.%]+\]\s*/, '');
    g.date = h[2]; g.playDraw = h[3]; g.result = h[4];
    let mode = 'pre', sec = null, heroCount = 0, oppCount = 0;
    for (const raw of lines.slice(1)) {
      const line = raw.trim();
      if (!line) continue;
      if (line === '--0--') { mode = 'hero-setup'; continue; }
      if (line === '--Opp--') {
        if (mode === 'hero-setup') { mode = 'opp-setup'; continue; }
        oppCount++;
        sec = { who: 'opp', turn: oppCount, phases: [] }; g.sections.push(sec); mode = 'turn'; continue;
      }
      const tm = line.match(/^--T(\d+)--$/);
      if (tm) { heroCount = parseInt(tm[1]); sec = { who: 'hero', turn: heroCount, phases: [] }; g.sections.push(sec); mode = 'turn'; continue; }
      if (line.startsWith('SEED_H: ')) { g.seedH = line.slice(8).split('|'); continue; }
      if (line.startsWith('SEED_O: ')) { g.seedO = line.slice(8).split('|'); continue; }
      if (mode === 'hero-setup') {
        if (line.startsWith('Mull?:')) g.heroMulls = parseInt(line.split(':')[1]) || 0;
        else if (line.startsWith('Hand:')) g.heroHand = parseHand(line.slice(5));
        continue;
      }
      if (mode === 'opp-setup') {
        if (line.startsWith('O.Mull?:')) g.oppMulls = parseInt(line.split(':')[1]) || 0;
        else if (line.startsWith('O.Hand:')) {
          g.oppHand = parseHand(line.slice(7));
          // log format v9: hidden cards are "Unknown" ("O.Hand: Lightning Bolt, 6x Unknown")
          if (g.oppHand && g.oppHand.includes('Unknown')) {
            g.oppUnknown = g.oppHand.filter(c => c === 'Unknown').length;
            g.oppHand = g.oppHand.filter(c => c !== 'Unknown');
          }
        }
        continue;
      }
      if (line.startsWith('End:')) { g.end = line.slice(4).trim(); mode = 'post'; continue; }
      if (line.startsWith('Grades:')) { g.grades = line.slice(7).trim(); continue; }
      if (line.startsWith('Problems:')) { g.problems = line.slice(9).trim(); continue; }
      if (line.startsWith('Notes:')) { g.notes = line.slice(6).trim(); continue; }
      if (mode !== 'turn' || !sec) continue;
      const lm = line.match(/^\[Life H (-?\d+) \/ O (-?\d+)\]/);
      if (lm) { sec.life = [parseInt(lm[1]), parseInt(lm[2])]; continue; }
      const pm = line.match(/^(uk|dr|m1|co|m2|et):\s*(.*)$/);
      if (pm) {
        const content = pm[2].trim();
        if (!content) continue;
        for (let seg of content.split(/\s*\/\/\s*/)) {
          seg = seg.trim(); if (!seg) continue;
          let actor = sec.who;
          const am = seg.match(/^(hero|opp):\s*/i);
          if (am) { actor = am[1].toLowerCase(); seg = seg.slice(am[0].length); }
          if (!seg) continue;
          for (const a of groupActions(splitTop(seg).map(normItem).filter(Boolean))) sec.phases.push({ phase: pm[1], actor, text: a });
        }
      } else if (/^\[.*\]$/.test(line)) {
        sec.phases.push({ phase: 'et', actor: sec.who, text: line });
      }
    }
    return g;
  }

  // translator v3 wording -> the older wording the rules below know
  function normItem(a) {
    a = a.trim();
    if (/^[^()]+ chooses [^()]+$/i.test(a) || /\((non)?creature cards to hand, rest to graveyard\)$/i.test(a)) return '';
    return a.replace(/^(Dredge .+?) to hand \(mill (\d+) to graveyard: /i, '$1 (mill $2: ')
      .replace(/ mills (\d+) to graveyard: /i, ' mills $1: ')
      .replace(/^Mill (\d+) to graveyard: /i, 'Effect mills $1: ')  // opponent's mill effect on us (Thought Scour)
      .replace(/^(Cycle|discard|Sac) (.+?) to graveyard$/i, '$1 $2')
      .replace(/ picks (.+?) to hand$/i, ' picks $1')
      .replace(/ without paying its mana cost(?= with |$)/i, '')
      .replace(/ choosing "[^"]*"/gi, '')  // modal choice text (Thraben Charm, Cast into the Fire ...)
      .replace(/\.\((.*)\)$/, ' ($1)');
  }
  // comma split that ignores commas inside () and []
  function splitTop(text) {
    const out = []; let depth = 0, cur = '';
    for (const ch of text) {
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out.filter(Boolean);
  }

  // "X mills 4: a, b, c, d" and "X reveals a, b, c, d" come split by commas; rejoin them
  // card names that contain ", " (the item separator): rejoin "Leonardo" + "Big Brother ..."
  const COMMA_NAMES = [['Leonardo', 'Big Brother'], ['Page', 'Loose Leaf'], ['Oroku Saki', 'Shredder Rising']];
  function joinCommaNames(parts) {
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      let p = parts[i];
      for (const [a, b] of COMMA_NAMES)
        if ((p === a || p.endsWith(' ' + a)) && i + 1 < parts.length && parts[i + 1].startsWith(b)) p = p + ', ' + parts[++i];
      out.push(p);
    }
    return out;
  }
  function groupActions(parts) {
    parts = joinCommaNames(parts);
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const mm = p.match(/^(.+?) mills (\d+):\s*(.*)$/i);
      if (mm) {
        const n = parseInt(mm[2]);
        const cards = mm[3] ? [mm[3]] : [];
        while (cards.length < n && i + 1 < parts.length) cards.push(parts[++i]);
        out.push(`${mm[1]} mills ${n}: ${cards.join(', ')}`);
        continue;
      }
      // recorder: "Winding Way (creature): reveals 4: a, b, c, d → hand: a, b, GY: c, d" (lists split by commas)
      const ww = p.match(/^(.+?) \(([^)]*)\): reveals (\d+): (.*)$/i);
      if (ww) {
        const n = parseInt(ww[3]); let rest = [ww[4]];
        while (!/(^|, |; )GY: /.test(rest.join(', ')) && i + 1 < parts.length) rest.push(parts[++i]);
        const txt = rest.join(', ');
        let hand, gy;
        if (/; GY: /.test(txt)) {
          // format v10+: names split by " | ", lists by "; " ("→ hand: a | b; GY: c | d"), empty list = (none)
          const names = t => t.split(' | ').map(x => x.trim()).filter(x => x && x !== '(none)');
          hand = names((txt.split(' → hand: ')[1] || '').split('; GY: ')[0]);
          gy = names(txt.split('; GY: ')[1] || '');
        } else {
          // before v10: everything split by ", " ("→ hand: a, b, GY: c, d")
          const gyStart = txt.search(/(^|, )GY: /);
          const handTxt = txt.slice(0, gyStart).split(' → hand: ')[1] || '';
          hand = handTxt.split(', ').map(x => x.trim()).filter(x => x && x !== '(none)');
          gy = [];
          const first = txt.slice(gyStart).replace(/^(, )?GY: /, '').trim();
          if (first && first !== '(none)') gy.push(first);
          while (gy.length < n - hand.length && i + 1 < parts.length) gy.push(parts[++i].trim());
        }
        out.push(`${ww[1]} reveals to hand [${hand.join(' | ')}] GY [${gy.join(' | ')}]`);
        continue;
      }
      const rm = p.match(/^(.+?) reveals (.+)$/i);
      if (rm && !/hand/i.test(rm[2])) {
        const cards = [rm[2]];
        const last = () => / ?\([^()]*rest to graveyard\)$/i;
        while (cards.length < 4 && !last().test(cards[cards.length - 1]) && i + 1 < parts.length &&
          !/ picks |^(flashback|unearth|sac|discard|draw|dredge|cycle|cast|block|activate|search) | by revealing | attacks?$/i.test(parts[i + 1])) cards.push(parts[++i]);
        out.push(`${rm[1]} reveals ${cards.join(', ').replace(last(), '')}`);
        continue;
      }
      out.push(p);
    }
    return out;
  }

  // ---------- state ----------
  function newSide(hand, lib, hidden) {
    return { life: 20, hand: hand ? hand.slice() : [], handHidden: hidden, handExtra: 0,
      bf: [], gy: [], ex: [], lib: lib };
  }
  function zonesOf(side) { return [side.hand, side.handExtra, side.bf.map(c => c.name), side.gy, side.ex]; }
  function clone(s) { return JSON.parse(JSON.stringify(s)); }
  function rm(arr, name) { const i = arr.indexOf(name); if (i >= 0) { arr.splice(i, 1); return true; } return false; }
  const same = (a, b) => a === b || a.toLowerCase() === b.toLowerCase();
  const bare = n => n.replace(/ token$/i, '');
  const sameTok = (c, n) => c.tok && same(bare(c.name), bare(n));
  const bfIndex = (bf, name, ok) => { ok = ok || (() => true); let i = bf.findIndex(c => c.name === name && ok(c)); if (i < 0) i = bf.findIndex(c => same(c.name, name) && ok(c)); if (i < 0) i = bf.findIndex(c => sameTok(c, name) && ok(c)); return i; };
  function rmBf(bf, name) { const i = bfIndex(bf, name); if (i >= 0) return bf.splice(i, 1)[0]; return null; }
  function clean(n) { return n.replace(/\s*★/g, '').replace(/\s*\[tapped\]/gi, '').replace(/\s*\((?:HL|OL)[+-]\d+\)/g, '').trim(); }

  function makeEngine(cardDB, opts) {
    opts = opts || {};
    const oppName = (opts.opponentName || '').toLowerCase();
    const db = Object.assign({ 'Insectile Abberation': 'Creature|U', 'Insectile Aberration': 'Creature|U' }, cardDB || {});
    const lower = {}; for (const k in db) lower[k.toLowerCase()] = k;
    function entry(name) { if (db[name]) return db[name]; const k = lower[name.toLowerCase()]; return k ? db[k] : null; }
    function typeOf(name) { const e = entry(name); return e ? e.split('|')[0] : null; }
    const TOKENS = /^(eldrazi spawn|plant|zombie|food|blood|map|clue|treasure|human soldier|samurai|warrior|skeleton)$/i;
    function isToken(name) { return TOKENS.test(name) || /\btoken$/i.test(name) || (opts.tokens || []).includes(name); }
    function isKnown(name) { return !!entry(name) || isToken(name); }
    function zoneOf(name) {
      if (isToken(name)) return /treasure|food|clue|map|blood|powerstone|incubator/i.test(name) ? 'other' : 'creature';
      const t = typeOf(name) || '';
      if (/Land/.test(t)) return 'land';
      if (/Creature/.test(t)) return 'creature';
      return 'other';
    }
    function isSpell(name) { const t = typeOf(name) || ''; return /Instant|Sorcery/.test(t); }
    let curSec = -1;
    function card(name, extra) { return Object.assign({ name, zone: zoneOf(name), tapped: false, tok: isToken(name), sec: curSec }, extra || {}); }
    function tokenName(raw) {
      let n = raw.trim().replace(/^(a|an)\s+/i, '').replace(/^\d+\/\d+\s+/, '').replace(/\s+token$/i, '');
      n = n.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
      return n + ' Token';
    }

    // returns {kind:'note'|'skip'|'ok'|'unknown'}
    function apply(st, actor, phase, text) {
      let me = st[actor], them = st[actor === 'hero' ? 'opp' : 'hero'];
      for (const m of text.matchAll(/\(HL([+-]\d+)\)/g)) st.hero.life += parseInt(m[1]);
      for (const m of text.matchAll(/\(OL([+-]\d+)\)/g)) st.opp.life += parseInt(m[1]);
      const tapped = /\[tapped\]/i.test(text);
      let a = text.replace(/\s*\((?:HL|OL)[+-]\d+\)/g, '').replace(/\s*★/g, '').trim();

      const owners = [me, them];
      const toGy = (side, name) => { if (!isToken(name)) side.gy.push(name); };
      const fromBfAny = (name) => { for (const s of owners) { const c = rmBf(s.bf, name); if (c) return [s, c]; } return null; };
      // the log says this card is in the graveyard; if we still have it in play, its death wasn't logged
      const fromGy = (side, name) => rm(side.gy, name) || !!rmBf(side.bf, name);
      // a permanent leaving play: unearthed creatures are exiled instead of going to the graveyard
      const leaveBf = (name, preferUnearthed) => {
        for (const s of owners) {
          let i = preferUnearthed ? s.bf.findIndex(c => same(c.name, name) && c.unearthed) : -1;
          if (i < 0) i = bfIndex(s.bf, name);
          if (i >= 0) { const c = s.bf.splice(i, 1)[0]; if (!c.tok) (c.unearthed ? s.ex : s.gy).push(name); st._ueExiled = c.unearthed ? name : null; return [s, c]; }
        }
        return null;
      };
      // "X dies // X exiled (unearth ...)": it was the unearthed copy that left
      const exiledNext = (n) => (st._after || []).some(x => x.toLowerCase().startsWith(n.toLowerCase() + ' exiled (unearth'));
      const libOut = (side, n, names) => {
        if (typeof side.lib === 'number') side.lib = Math.max(0, side.lib - n);
        // remember which cards came off the library this step (used by the review plugin)
        if (names && st._fromLib) st._fromLib[side === st.hero ? 'hero' : 'opp'].push(...names);
      };
      const handAdd = (side, name) => { if (side.handHidden) side.handExtra++; else side.hand.push(name); };
      const handRm = (side, name) => { if (rm(side.hand, name) || rm(side.hand, '(unknown card)') || rm(side.hand, 'Unknown')) return true; if (side.handHidden && side.handExtra > 0) { side.handExtra--; return true; } return false; };
      // MTGO exports can tag a whole "// opp: a, b, c" run with one actor, so find the card's real owner
      const sideWith = (zone, name) => me[zone].includes(name) ? me : them[zone].includes(name) ? them : null;
      // whose card is this? One side has it in play, else in the graveyard, hand or exile; if both or neither, the acting player's
      const ownerOf = (n) => {
        for (const has of [s => s.bf.some(c => sameTok(c.name, n)), s => s.gy.includes(n) || s.hand.includes(n) || s.ex.includes(n)]) {
          if (has(me) !== has(them)) return has(me) ? me : them;
          if (has(me)) return me;
        }
        const hc = opts.heroCards;
        return hc && hc.length ? (hc.includes(n) ? st.hero : st.opp) : me;
      };
      let m;

      if ((m = a.match(/^.+? reveals to hand \[(.*)\] GY \[(.*)\]$/))) {
        const hand = m[1] ? m[1].split(' | ') : [], gy = m[2] ? m[2].split(' | ') : [];
        for (const n of hand) handAdd(me, n);
        for (const n of gy) toGy(me, n);
        libOut(me, hand.length + gy.length, hand.concat(gy)); return { kind: 'ok' };
      }
      // where the next loose "X to hand / top / bottom / exile" comes from
      if (a === 'search') st._src = 'search';
      else if (/^shuffle/i.test(a)) st._src = null;
      else if (/^(Experimental Synthesizer (ETB|LTB|to graveyard|dies)|Wrenn's Resolve|Reckless Impulse).* resolves/i.test(a)) st._src = 'impulse';
      else if (/^(Faerie Seer|Augur of Bolas) ETB resolves/i.test(a)) st._src = 'look';
      else if (/^(?:Hero|Opp) draws \d|^draw |^Brainstorm/i.test(a)) st._src = 'hand';
      const fromLibrary = st._src && st._src !== 'hand';

      // trailing commentary in brackets, e.g. "X attacks [Fixing life totals]"
      let note = null;
      if ((m = a.match(/^(.+?)\s*\[([^\]]{3,})\]$/)) && !/^(tapped|put into play)$/i.test(m[2]) && !/countered$/i.test(m[2])) {
        note = m[2]; a = m[1].trim();
        const r = apply(st, actor, phase, a);
        return Object.assign(r, { note: (r.note ? r.note + ' · ' : '') + note });
      }
      if ((m = a.match(/^(Hero|Opp) draws \d+ \((.+)\)$/i))) {
        const side = st[m[1].toLowerCase()];
        for (const n of m[2].split(',').map(s => s.trim()).filter(Boolean)) { handAdd(side, n); libOut(side, 1, [n]); }
        return { kind: 'ok' };
      }
      // pings: when the log gives no (OL-1)/(HL-1), the number in the text is the life change
      if ((m = a.match(/^(.+?) deals (\d+) damage(?: resolves)?$/i))) { if (!/\((?:HL|OL)[+-]\d+\)/.test(text)) { const o = ownerOf(m[1]); (o === me ? them : me).life -= parseInt(m[2]); } return { kind: 'ok' }; }
      if ((m = a.match(/^Lotleth Giant deals (\d+) damage \(/i))) { them.life -= parseInt(m[1]); return { kind: 'ok' }; }
      if ((m = a.match(/^(.+?): gain (\d+) life/i))) { ownerOf(m[1]).life += parseInt(m[2]); return { kind: 'ok' }; }
      if (/^(.+?) [+-]\d+ [^()]+\((\d+ total|none remaining)\)$/.test(a) && !/\+1\/\+1/.test(a)) return { kind: 'skip' };
      if ((m = a.match(/^(.+?) (?:with|by|choosing) .+$/)) && isKnown(m[1].trim()) && !/^(Block|Activate|Exile|Return|Sac|discard|draw|Cycle|flashback|Unearth|Escape|cast) /i.test(a.replace(/^Cast Down/, 'Cast_Down'))) {
        return apply(st, actor, phase, m[1].trim() + (/ with Bestow/i.test(a) ? '' : ''));
      }
      if ((m = a.match(/^\[(.+) countered\]$/i))) {
        const n = clean(m[1]); const f = fromBfAny(n);
        if (f) toGy(f[0], n);
        return { kind: 'ok' };
      }
      if (/^\[.*\]$/.test(a)) return { kind: 'note', note: a.slice(1, -1) };
      if (a === '(dredge)') { st._drawDone = true; return { kind: 'skip' }; }
      if (a === 'search' || /^shuffle( library)?$/i.test(a)) return { kind: 'skip' };
      if (a === '(unknown)') { handAdd(me, '(unknown card)'); libOut(me, 1, ['(unknown card)']); return { kind: 'ok' }; }

      if ((m = a.match(/^Activate (.+?) \((.*)\) targeting (.+)$/i))) {
        const eff = m[2], tgt = m[3].trim();
        if (/graveyard/i.test(eff) && /exile/i.test(eff)) {
          const names = tgt.split(/\s+and\s+/).map(s => s.trim());
          if (names.every(n => isKnown(n))) {
            for (const n of names) { for (const s of owners) if (rm(s.gy, n)) { s.ex.push(n); break; } }
          } else {
            const side = tgt.toLowerCase() === oppName ? st.opp : (oppName ? st.hero : them);
            side.ex.push(...side.gy); side.gy.length = 0;
          }
        } else if (/graveyard to your hand/i.test(eff)) {
          for (const n of tgt.split(/\s+and\s+/)) { if (rm(me.gy, n.trim())) handAdd(me, n.trim()); }
        }
        return { kind: 'ok' };
      }
      if ((m = a.match(/all graveyard(?: \(\d+\))? to exile/i))) { me.ex.push(...me.gy); me.gy.length = 0; return { kind: 'ok' }; }

      // recorder lines that describe damage or an effect: life changes here, deaths have their own lines
      if ((m = a.match(/^Combat damage: (\d+) to (Hero|Opp)\b/i))) { st[m[2].toLowerCase()].life -= parseInt(m[1]); return { kind: 'ok' }; }
      if (/^.+? deals \d+ damage to /i.test(a) || /^.+?: .+ is gone$/i.test(a) || /^.+?: .+ gets? [+-]\d+\/[+-]\d+/i.test(a) || /: no creatures in graveyard$/i.test(a) ||
          /^.+? adds (\{[^}]+\})+/i.test(a) || /^.+ blocks? .+$/.test(a) || /^token to GY$/i.test(a)) return { kind: 'skip' };
      if ((m = a.match(/^.+?: (hero|opp) loses (\d+) life$/i))) { return { kind: 'ok' }; }
      if ((m = a.match(/^(.+?) exiles opponent's graveyard/i))) {
        const src = m[1].trim(), own = me.bf.some(c => same(c.name, src)) || !them.bf.some(c => same(c.name, src)) ? me : them, tgt = own === me ? them : me;
        tgt.ex.push(...tgt.gy); tgt.gy.length = 0; return { kind: 'ok' };
      }
      if ((m = a.match(/^(.+?): draw (.+)$/i)) && isKnown(m[1].trim())) { const s = me.bf.some(c => c.name === m[1].trim()) ? me : them.bf.some(c => c.name === m[1].trim()) ? them : me; handAdd(s, m[2].trim()); libOut(s, 1, [m[2].trim()]); return { kind: 'ok' }; }
      if ((m = a.match(/^Exile (.+?) from library(?:\s*\(.*\))?$/i))) { const n = m[1].trim(); me.ex.push(n); libOut(me, 1, [n]); return { kind: 'ok' }; }

      if (/ (resolves|fizzles)\b/i.test(a) || /ETB resolves/i.test(a)) return { kind: 'skip' };
      if ((m = a.match(/^(.+?) attacks?$/i))) {
        const c = me.bf.find(c => c.name === m[1].trim() && !c.tapped) || me.bf.find(c => c.name === m[1].trim());
        if (c) c.tapped = true;
        return { kind: 'ok' };
      }
      if (/^Block /i.test(a) || / trigger(ed)?$/i.test(a) || / activated$/i.test(a) || /^Activate /i.test(a) ||
          /enters tapped$/i.test(a) || /mana ability/i.test(a) || /^reveals? /i.test(a) || /^Flip /i.test(a) ||
          /^takes /i.test(a) || /library empty/i.test(a) || /chose not to mill/i.test(a) || / enchants /i.test(a) ||
          /^.+: gain \d+ life/i.test(a) || /^(Mulligan|Keep)/i.test(a)) return { kind: 'skip' };

      if (st._src === 'impulse' && (m = a.match(/^(.+?) to exile$/i))) { const n = m[1].trim(); me.ex.push(n); libOut(me, 1, [n]); return { kind: 'ok' }; }
      if ((m = a.match(/^(.+?) exiled \(unearth/i)) || (m = a.match(/^(.+?) (?:is exiled|to exile)$/i))) {
        const n = m[1].trim();
        if (st._ueExiled === n) { st._ueExiled = null; return { kind: 'ok' }; } // already exiled when it left play
        let f = null;
        for (const sd of owners) { const i = sd.bf.findIndex(c => same(c.name, n) && c.unearthed); if (i >= 0) { f = [sd, sd.bf.splice(i, 1)[0]]; break; } }
        if (!f && /\(unearth/i.test(a)) { /* the unearthed copy is already gone */ return { kind: 'ok' }; }
        if (!f) f = fromBfAny(n);
        if (f) { if (!f[1].tok) f[0].ex.push(n); }
        else { for (const sd of owners) if (rm(sd.gy, n)) { sd.ex.push(n); break; } } // it "died" a step earlier
        return { kind: 'ok' };
      }
      if ((m = a.match(/^(?:Monarch )?draw (.+?)(?:\s*\(.*\))?$/i))) { handAdd(me, m[1].trim()); libOut(me, 1, [m[1].trim()]); return { kind: 'ok' }; }
      if ((m = a.match(/^discard (.+?)(?:\s*\(.*\))?$/i))) { const n = m[1].trim(); const s = sideWith('hand', n) || me; handRm(s, n); s.gy.push(n); return { kind: 'ok' }; }
      if ((m = a.match(/^Sac (.+?)(?:\s*\(.*\))?$/i))) {
        const n = m[1].trim(); const f = leaveBf(n, /\(unearthed\)/i.test(a) || exiledNext(n)); (st._sacs = st._sacs || []).push(n);
        if (!f) toGy(me, n);
        return { kind: 'ok' };
      }
      if ((m = a.match(/^(.+?) (dies in combat|dies|leaves the battlefield|is destroyed|is put into (?:the |a )?graveyard|to graveyard|to another zone)$/i))) {
        leaveBf(m[1].trim(), exiledNext(m[1].trim()));
        return { kind: 'ok' };
      }
      if ((m = a.match(/^Exile (.+?) from (?:the |a |your |their )?graveyard$/i))) {
        const n = m[1].trim();
        if (rm(me.gy, n)) me.ex.push(n); else if (rm(them.gy, n)) them.ex.push(n);
        return { kind: 'ok' };
      }
      if ((m = a.match(/^Exile (.+?)(?:\s*\(.*\))?$/i))) {
        const n = m[1].trim(); const f = fromBfAny(n);
        if (f) { if (!f[1].tok) f[0].ex.push(n); }
        else if (rm(me.gy, n)) me.ex.push(n);
        else if (rm(them.gy, n)) them.ex.push(n);
        else if (handRm(me, n)) me.ex.push(n);
        else me.ex.push(n);
        return { kind: 'ok' };
      }
      if ((m = a.match(/^.+?: (.+?) returned to (?:your |their )?hand$/i)) || (m = a.match(/^(.+?) returned to (?:your |their )?hand$/i))) {
        const n = m[1].trim(); const s2 = sideWith('gy', n) || sideWith('ex', n) || me;
        rm(s2.gy, n) || rm(s2.ex, n) || rmBf(s2.bf, n); handAdd(s2, n); return { kind: 'ok' };
      }
      if ((m = a.match(/^Return (.+?) to hand from exile$/i))) { const n = m[1].trim(); rm(me.ex, n); handAdd(me, n); return { kind: 'ok' }; }
      if ((m = a.match(/^Return (.+?) to (?:its owner's |their )?hand$/i))) {
        const n = m[1].trim();
        if (rm(me.gy, n) || rm(me.ex, n) || rmBf(me.bf, n)) { handAdd(me, n); return { kind: 'ok' }; }
        if (rmBf(them.bf, n) || rm(them.gy, n)) { handAdd(them, n); return { kind: 'ok' }; }
        handAdd(me, n); return { kind: 'ok' };
      }
      if ((m = a.match(/^(.+?) returns to (?:the )?battlefield(?: from exile)?$/i))) {
        const n = m[1].trim(); const s = sideWith('gy', n) || sideWith('ex', n) || me;
        rm(s.gy, n) || rm(s.ex, n); s.bf.push(card(n)); return { kind: 'ok' };
      }
      if ((m = a.match(/^(.+?) returns to hand$/i))) {
        const n = m[1].trim();
        if (rmBf(me.bf, n) || rm(me.gy, n) || rm(me.ex, n)) handAdd(me, n);
        else if (rmBf(them.bf, n)) handAdd(them, n);
        else handAdd(me, n);
        return { kind: 'ok' };
      }
      if ((m = a.match(/^flashback (.+?)(?:\s*\(.*\))?(?:\s*@.*)?$/i))) {
        const n = m[1].trim(); const s = sideWith('gy', n) || me; fromGy(s, n); s.ex.push(n);
        // "flashback Dread Return (sacrificed A, B, C) @ X": the sacrificed creatures leave play
        const sac = a.match(/\(sacrificed ([^)]*)\)/i);
        if (sac) for (const c of sac[1].split(',').map(x => x.trim()).filter(Boolean)) { const k = (st._sacs || []).findIndex(x => same(bare(x), bare(c))); if (k >= 0) st._sacs.splice(k, 1); else leaveBf(c, true); } // skip the ones already logged as "Sac X"
        st._sacs = [];
        return { kind: 'ok' };
      }
      if (!/^Escape Tunnel/.test(a) && (m = a.match(/^Escape (.+?)(?:\s*\(.*\))?(?:\s*@.*)?$/i))) {
        const n = m[1].trim(); const s = sideWith('gy', n) || me; rm(s.gy, n);
        if (isSpell(n)) s.ex.push(n); else s.bf.push(card(n));
        return { kind: 'ok' };
      }
      if ((m = a.match(/^(?:cast|play) (.+?) from exile(?:\s*\(.*\))?(?:\s*@.*)?$/i))) {
        const n = m[1].trim(); const s = sideWith('ex', n) || me; rm(s.ex, n);
        if (isSpell(n)) s.gy.push(n); else s.bf.push(card(n));
        return { kind: 'ok' };
      }
      if ((m = a.match(/creates? (\d+ )?(?:a |an )?(?:\d+\/\d+ )?(.+? tokens?)$/i))) {
        const count = m[1] ? parseInt(m[1]) : 1;
        const tn = tokenName(m[2].replace(/tokens$/i, 'token'));
        for (let i = 0; i < count; i++) me.bf.push(Object.assign(card(tn), { tok: true, zone: zoneOf(tn) }));
        return { kind: 'ok' };
      }
      if (/ creates? /i.test(a)) return { kind: 'skip' };
      if ((m = a.match(/^Dredge (.+?)\s*\(mill (\d+):\s*(.*)\)$/i))) {
        const n = m[1].trim(); const s0 = sideWith('gy', n); if (s0 && s0 !== me) { me = s0; them = st[me === st.hero ? 'opp' : 'hero']; }
        fromGy(me, n); handAdd(me, n); if (phase === 'dr') st._drawDone = true;
        const milled = m[3].split(',').map(clean).filter(Boolean);
        for (const c of milled) toGy(me, c);
        libOut(me, milled.length, milled); return { kind: 'ok', milled };
      }
      const srcSide = (src) => (!me.bf.some(c => c.name === src) && them.bf.some(c => c.name === src)) ? them : me;
      if ((m = a.match(/^(.+?) mills (\d+):\s*(.*)$/i))) {
        me = srcSide(m[1].trim());
        const milled = m[3].split(',').map(clean).filter(Boolean);
        for (const c of milled) toGy(me, c);
        libOut(me, milled.length, milled); return { kind: 'ok', milled };
      }
      if ((m = a.match(/^(.+?) reveals (.+)$/i))) {
        me = srcSide(m[1].trim());
        const milled = m[2].split(',').map(clean).filter(Boolean);
        for (const c of milled) toGy(me, c);
        libOut(me, milled.length, milled); return { kind: 'ok', milled };
      }
      if ((m = a.match(/^Cycle (.+?)$/i))) { const n = m[1].trim(); const s = sideWith('hand', n) || me; handRm(s, n); s.gy.push(n); return { kind: 'ok' }; }
      if (/ picks (?:(?:non)?creature|land) for /i.test(a)) return { kind: 'skip' };  // Winding Way mode choice, not a card
      if (/: library empty(, nothing milled)?$/i.test(a) || /^nothing milled$/i.test(a)) return { kind: 'skip' };  // format v10 "<source>: library empty, nothing milled"
      if ((m = a.match(/^.+? picks (.+?)$/i))) { const n = clean(m[1]); const s = sideWith('gy', n) || me; rm(s.gy, n); handAdd(s, n); return { kind: 'ok' }; }
      if ((m = a.match(/^Unearth (.+?)(?:\s*\(.*\))?$/i))) {
        const n = m[1].trim(); const s = sideWith('gy', n) || me; fromGy(s, n); s.bf.push(card(n, { unearthed: true, zone: 'creature' })); return { kind: 'ok' };
      }
      if ((m = a.match(/^(.+?) \[put into play\],\s*(.+?) returns to hand$/i))) {
        const ninja = m[1].trim(), back = m[2].trim();
        handRm(me, ninja); const old = rmBf(me.bf, back); me.bf.push(card(ninja, { tapped: !!(old && old.tapped) })); handAdd(me, back);
        return { kind: 'ok' };
      }
      if ((m = a.match(/^(.+?) \[put into play\]$/i))) {
        const n = m[1].replace(/\s*\[tapped\]/i, '').trim(); if (st._src === 'search' || !(handRm(me, n) || rm(me.gy, n) || rm(me.ex, n) )) libOut(me, 1, [n]); me.bf.push(card(n, { tapped })); return { kind: 'ok' };
      }
      if ((m = a.match(/^(.+?) to GY$/i))) {
        const n = m[1].trim();
        if (!(rmBf(me.bf, n) || handRm(me, n))) libOut(me, 1, [n]);
        me.gy.push(n); return { kind: 'ok' };
      }
      if ((m = a.match(/^(.+?) to hand$/i))) {
        const n = m[1].trim();
        if (fromLibrary || !(rm(me.gy, n) || rm(me.ex, n))) libOut(me, 1, [n]);
        handAdd(me, n); return { kind: 'ok' };
      }
      if ((m = a.match(/^(.+?) to exile$/i))) {
        const n = m[1].trim(); rmBf(me.bf, n) || handRm(me, n) || rm(me.gy, n); me.ex.push(n); return { kind: 'ok' };
      }
      if ((m = a.match(/^(.+?) to (top|bottom) of library(.*)$/i))) {
        const n = m[1].trim();
        const moved = !fromLibrary && (handRm(me, n) || rm(me.gy, n) || rm(me.ex, n) || !!rmBf(me.bf, n));
        if (moved && typeof me.lib === 'number') me.lib++;
        const note = (m[3].match(/\[(.*)\]/) || [])[1];
        return note ? { kind: 'note', note } : { kind: 'ok' };
      }
      if ((m = a.match(/^Morph \((.+?)\)$/i))) { const n = m[1].trim(); handRm(me, n); me.bf.push(card(n, { zone: 'creature', morph: true })); return { kind: 'ok' }; }
      if ((m = a.match(/^(.+?) \+(\d+) \+1\/\+1 \((\d+) total\)$/))) {
        const c = me.bf.find(c => c.name === m[1].trim()) || them.bf.find(c => c.name === m[1].trim());
        if (c) c.counters = parseInt(m[3]);
        return { kind: 'ok' };
      }
      if ((m = a.match(/^(\d+)x\s+(.+)$/))) {
        let r = { kind: 'ok' };
        for (let i = 0; i < parseInt(m[1]); i++) r = apply(st, actor, phase, m[2]);
        return r;
      }

      // a bare card name
      let name = a.replace(/\s*@\s*.+$/, '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s*\[tapped\]\s*/gi, '').replace(/\s*\[.*?\]\s*/g, ' ').trim();
      if (!name) return { kind: 'skip' };
      // the first card named on the draw line is the draw; anything after it was played
      if (phase === 'dr' && !st._drawDone) { st._drawDone = true; handAdd(me, name); libOut(me, 1, [name]); return { kind: 'ok' }; }
      if (!/^[A-Z0-9"'\u00C0-\u024F]/.test(name)) return { kind: 'unknown' };
      const known = isKnown(name);
      // "Molten Gatekeeper (OL-1)": a trigger of a card already in play, not a new copy
      if (!me.hand.includes(name) && me.bf.some(c => same(c.name, name)) && (!me.handHidden || /\((?:HL|OL)[+-]\d+\)/.test(text))) return { kind: 'skip' };
      const heroCards = opts.heroCards || null;
      if (!me.handHidden && !me.hand.includes(name)) {
        // an MTGO "// hero: ..." run often names the other player's trigger source, e.g. "Refurbished Familiar"
        if (them.bf.some(c => c.name === name && c.sec === st._sec)) return { kind: 'skip' };
        const mine = me === st.hero && heroCards && heroCards.includes(name);
        if (!mine && (them.hand.includes(name) || (them.handHidden && (!heroCards || me !== st.hero || !heroCards.includes(name))))) me = them;
      } else if (me.handHidden && them.hand.includes(name) && (!/^(Forest|Island|Swamp|Mountain|Plains)$/.test(name) || ![...me.bf.map(c => c.name), ...me.gy, ...me.ex].includes(name)) && (!heroCards || heroCards.includes(name))) {
        me = them;
      }
      if (isSpell(name) || (/ @ /.test(a) && known && zoneOf(name) === 'other' && !/Aura|Enchantment|Artifact/.test(typeOf(name) || '') ) || /\(Madness\)/i.test(a)) {
        handRm(me, name); me.gy.push(name); return { kind: 'ok', cast: true };
      }
      // "search, <card>" and a land fetched by a sacrificed land come from the library
      if (st._src === 'search' || (/^Sac .*(Landscape|Wilds|Expanse)/.test(st._prev || '') && zoneOf(name) === 'land')) { libOut(me, 1, [name]); st._src = null; }
      else handRm(me, name);
      me.bf.push(card(name, { tapped }));
      return { kind: known ? 'ok' : 'unknown', cast: true };
    }

    function build(g) {
      const libH = g.seedH ? g.seedH.length : 60 - (g.heroHand || []).length;
      const libO = g.seedO ? g.seedO.length : (g.oppHand ? 60 - g.oppHand.length - (g.oppUnknown || 0) : null);
      const st = { hero: newSide(g.heroHand, libH, false), opp: newSide(g.oppHand, libO, !g.oppHand || !!g.oppUnknown) };
      if (!g.oppHand) st.opp.handExtra = 7 - (g.oppMulls ? Math.min(g.oppMulls, 7) : 0);
      else if (g.oppUnknown) st.opp.handExtra = g.oppUnknown;
      const steps = [];
      const push = (s) => { s.state = clone(st); steps.push(s); };
      push({ kind: 'start', sec: -1, who: null, phase: null, text: 'Opening hands', label: 'Opening hands',
        fromLib: { hero: (g.heroHand || []).slice(), opp: (g.oppHand || []).slice() } });
      const unknown = [];
      g.sections.forEach((sec, si) => {
        curSec = si; st._sec = si; st._drawDone = false; st._src = null; st._prev = ''; st._sacs = [];
        const label = (sec.who === 'hero' ? 'Your turn ' : 'Opp turn ') + sec.turn;
        // untap the active player's permanents
        for (const c of st[sec.who].bf) c.tapped = false;
        push({ kind: 'start', sec: si, who: sec.who, phase: null, actor: sec.who, text: label + ' begins', label });
        for (const [ei, ev] of sec.phases.entries()) {
          const before = { hero: JSON.stringify(zonesOf(st.hero)), opp: JSON.stringify(zonesOf(st.opp)) };
          st._fromLib = { hero: [], opp: [] };
          st._after = sec.phases.slice(ei + 1, ei + 4).map(x => x.text);
          const r = apply(st, ev.actor, ev.phase, ev.text);
          st._prev = ev.text;
          const fromLib = st._fromLib; delete st._fromLib;
          // show who really acted when an MTGO "// opp:" run carried on into our own actions
          const ch = { hero: before.hero !== JSON.stringify(zonesOf(st.hero)), opp: before.opp !== JSON.stringify(zonesOf(st.opp)) };
          const other = ev.actor === 'hero' ? 'opp' : 'hero';
          if (ch[other] && !ch[ev.actor] && !/dies$|leaves the battlefield$|to graveyard$|to exile$|to another zone$|countered\]$/i.test(ev.text)) ev.actor = other;
          if (r.kind === 'skip' && /^(search|shuffle( library)?|\(dredge\))$/i.test(ev.text)) continue;
          if (r.kind === 'unknown') unknown.push(ev.text);
          push({ kind: r.kind === 'note' ? 'note' : 'action', sec: si, who: sec.who, phase: ev.phase, actor: ev.actor,
            text: ev.text, note: r.note, label, fromLib });
        }
        // unearthed creatures are exiled at end of turn
        for (const side of ['hero', 'opp']) {
          const left = st[side].bf.filter(c => c.unearthed);
          if (left.length) { st[side].bf = st[side].bf.filter(c => !c.unearthed); st[side].ex.push(...left.map(c => c.name)); }
        }
        const last = steps[steps.length - 1];
        if (sec.life) {
          const drift = st.hero.life !== sec.life[0] || st.opp.life !== sec.life[1];
          last.state = clone(st);
          if (drift) {
            st.hero.life = sec.life[0]; st.opp.life = sec.life[1];
            push({ kind: 'life', sec: si, who: sec.who, phase: last.phase, actor: null,
              text: `Life totals from log: You ${sec.life[0]} · Opp ${sec.life[1]}`, label, lifeSync: true });
          }
        } else last.state = clone(st);
      });
      if (g.end) push({ kind: 'end', sec: g.sections.length - 1, who: null, phase: null, text: g.end, label: 'Game over' });
      return { steps, unknown };
    }
    return { build, apply, typeOf, zoneOf, entry };
  }

  const api = { parseGame, makeEngine, PHASES, splitTop, groupActions };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ReplayEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
