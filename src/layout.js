// Breadboard layout planner.
//
// Model: standard 830-point boards. 63 columns; each column has a top strip
// (rows a-e) and a bottom strip (rows f-j) that are NOT connected across the
// centre gap. Four power rails (T+, T-, B+, B-) run the full length.
// When a circuit does not fit, more boards are added (up to MAX_BOARDS).
//
// Strategy:
//   1. ICs / modules straddle the gap (pin 1 bottom-left, notch left).
//   2. Multi-pin parts (transistors, pots, headers) go in consecutive columns.
//   3. Two-leg parts reuse a strip of their net where possible, else get a new strip.
//   4. Strips of the same net on one board are joined by jumpers; power/ground
//      strips are wired to that board's rails; nets that span boards get link
//      wires, and rails of different boards are tied together.

import { componentFamily, FAMILY_LABEL, resistorBands } from './parts.js';

export class PlanError extends Error {}

export const COLS = 63;
export const MAX_BOARDS = 6;
export const TOP_ROWS = ['a', 'b', 'c', 'd', 'e'];
export const BOT_ROWS = ['f', 'g', 'h', 'i', 'j'];
export const RAIL_COLS = Array.from({ length: COLS }, (_, i) => i + 1).filter(c => c % 6 !== 0);
export const RAIL_NAMES = {
  'T+': 'top + rail (red)', 'T-': 'top − rail (blue)',
  'B+': 'bottom + rail (red)', 'B-': 'bottom − rail (blue)',
};

export function netKind(name) {
  const n = String(name).replace(/^\//, '').trim();
  if (/^(GND|AGND|DGND|PGND|GNDA|GNDD|VSS|0|GROUND)$/i.test(n)) return 'gnd';
  if (/^(\+\d+(V\d*|\.\d+V?)?|\+?\d+V\d*|VCC\w*|VDD\w*|VBUS|VIN|VBAT|V\+|\+V\w*|\+BATT)$/i.test(n)) return 'power';
  return 'signal';
}

// With several boards, holes are written "B2·10d" = board 2, column 10, row d.
export const holeName = (h, multi = false) => (multi ? `B${h.bd + 1}·${h.col}${h.row}` : `${h.col}${h.row}`);
const pretty = n => String(n).replace(/^\//, '');
const half = row => (TOP_ROWS.includes(row) ? 'T' : 'B');

export function planBreadboard(netlist) {
  const warnings = [];

  // ---------- boards ----------
  const boards = [];
  function addBoard() {
    if (boards.length >= MAX_BOARDS) {
      throw new PlanError(`This circuit needs more than ${MAX_BOARDS} breadboards. Try converting a smaller section of the design.`);
    }
    const bd = boards.length;
    const strips = new Map();
    for (let c = 1; c <= COLS; c++) for (const h of ['T', 'B']) {
      strips.set(c + h, { bd, col: c, half: h, net: undefined, used: new Set() });
    }
    const rails = {};
    for (const r of ['T+', 'T-', 'B+', 'B-']) rails[r] = { used: new Set() };
    boards.push({ strips, rails, placedCols: [], icCursor: 12 });
    return bd;
  }
  addBoard();

  const S = (bd, c, h) => boards[bd].strips.get(c + h);
  const rowsOf = h => (h === 'T' ? TOP_ROWS : BOT_ROWS);
  const freeRows = s => rowsOf(s.half).filter(r => !s.used.has(r));
  const isFresh = s => s.net === undefined && s.used.size === 0;
  const netStrips = new Map();

  // ---------- parts ----------
  const pinNet = new Map();
  for (const net of netlist.nets) {
    if (net.nodes.length < 2) continue;
    for (const nd of net.nodes) pinNet.set(`${nd.ref}\u0000${nd.pin}`, net.name);
  }
  const parts = [];
  const skipped = [];
  for (const c of netlist.components) {
    if (c.ref.startsWith('#') || /(^|:)MountingHole|Fiducial|_logo|TestPoint/i.test(c.footprint)) { skipped.push(c.ref); continue; }
    const legs = c.pins.map(p => ({ pin: p.num, name: p.name, net: pinNet.get(`${c.ref}\u0000${p.num}`) ?? null }));
    if (!legs.some(l => l.net)) { skipped.push(c.ref); continue; }
    parts.push({ ...c, legs, family: componentFamily(c) });
  }
  if (!parts.length) throw new PlanError('No connected components were found in this netlist.');

  const isIC = c => c.legs.length >= 4 &&
    (c.family === 'ic' || c.family === 'module' || /DIP|SOIC|SOP|SIP/i.test(c.footprint) || /Nano|Arduino|Pico|Teensy|ESP32/i.test(`${c.footprint} ${c.lib} ${c.part}`));

  // Pin headers/sockets that only mate with a module we already place (e.g. the
  // Nano socket on the PCB) are redundant on a breadboard: the module itself is
  // plugged in directly.
  const moduleNets = new Set(parts.filter(c => isIC(c) && c.family === 'module').flatMap(c => c.legs.map(l => l.net).filter(Boolean)));
  if (moduleNets.size) {
    const dup = c => !isIC(c) && /Pin(Socket|Header)/i.test(c.footprint) &&
      c.legs.filter(l => l.net).every(l => moduleNets.has(l.net));
    const dups = parts.filter(dup);
    if (dups.length) {
      for (const c of dups) parts.splice(parts.indexOf(c), 1);
      skipped.push(...dups.map(c => c.ref));
      warnings.push(`${dups.map(c => c.ref).join(', ')} ${dups.length > 1 ? 'are' : 'is'} socket/header wiring for the module — not needed, the module plugs straight into the breadboard.`);
    }
  }

  // ---------- helpers ----------
  const placements = [];
  const center = bd => {
    const cols = boards[bd].placedCols;
    return cols.length ? cols.reduce((a, b) => a + b, 0) / cols.length : 22;
  };

  function occupy(s, row, leg) {
    s.used.add(row);
    if (leg.net) {
      if (s.net === undefined) {
        s.net = leg.net;
        if (!netStrips.has(leg.net)) netStrips.set(leg.net, []);
        netStrips.get(leg.net).push(s);
      }
    } else if (s.net === undefined) s.net = null;
  }

  function findRun(bd, len, halves, near) {
    let best = -1, bestCost = Infinity;
    for (let c = 1; c + len - 1 <= COLS; c++) {
      let ok = true;
      for (let k = 0; k < len && ok; k++) for (const h of halves) if (!isFresh(S(bd, c + k, h))) ok = false;
      if (!ok) continue;
      const cost = Math.abs(c + (len - 1) / 2 - near);
      if (cost < bestCost) { bestCost = cost; best = c; }
    }
    return best;
  }

  // New (unused) strip on board bd near a column; null when the board is full.
  function freshStrip(bd, nearCol, preferHalf, avoid, exclude = []) {
    let best = null, bestCost = Infinity;
    for (const s of boards[bd].strips.values()) {
      if (!isFresh(s) || exclude.includes(s)) continue;
      let cost = Math.abs(s.col - nearCol) + (s.half === preferHalf ? 0 : 15);
      if (avoid.some(a => Math.abs(a - s.col) < 3)) cost += 20;
      if (cost < bestCost) { bestCost = cost; best = s; }
    }
    return best;
  }

  // Boards ordered by how many of the part's nets already live there.
  const boardOrder = legs => boards.map((_, bd) => ({
    bd,
    score: legs.filter(l => l.net && (netStrips.get(l.net) || []).some(s => s.bd === bd)).length,
  })).sort((a, b) => b.score - a.score || a.bd - b.bd).map(x => x.bd);

  const record = (comp, kind, legs, extra = {}) => {
    const bd = legs[0].bd;
    const pl = { ref: comp.ref, value: comp.value, footprint: comp.footprint, family: comp.family, kind, bd, legs, ...extra };
    for (const l of legs) boards[bd].placedCols.push(l.col);
    placements.push(pl);
    return pl;
  };

  // ---------- 1. ICs and modules ----------
  for (const comp of parts.filter(isIC)) {
    const nums = comp.legs.map(l => l.pin);
    const numeric = nums.every(n => /^\d+$/.test(n));
    let n = Math.max(comp.legs.length, comp.fpPins || 0, numeric ? Math.max(...nums.map(Number)) : 0);
    if (n % 2) n++;
    if (!numeric) warnings.push(`${comp.ref}: pin numbers are not plain numbers; assumed pin order = DIP order.`);
    if (comp.family === 'ic' && !/DIP|PDIP/i.test(comp.footprint)) {
      warnings.push(`${comp.ref} (${comp.footprint || 'no footprint'}) is not a through-hole DIP. Use a DIP version or a breakout board so it fits the breadboard.`);
    }
    const hf = n / 2;
    if (hf > COLS) throw new PlanError(`${comp.ref} has ${n} pins — too wide for a breadboard.`);
    let bd = -1, c0 = -1;
    for (const b of boardOrder(comp.legs)) {
      c0 = findRun(b, hf, ['T', 'B'], boards[b].icCursor + (hf - 1) / 2);
      if (c0 >= 0) { bd = b; break; }
    }
    if (bd < 0) { bd = addBoard(); c0 = findRun(bd, hf, ['T', 'B'], 30); }
    const legs = [];
    for (let p = 1; p <= n; p++) {
      const found = numeric ? comp.legs.find(l => Number(l.pin) === p) : comp.legs[p - 1];
      const leg = found ? { ...found } : { pin: String(p), name: '', net: null };
      leg.bd = bd;
      if (p <= hf) { leg.col = c0 + p - 1; leg.row = 'f'; } else { leg.col = c0 + (n - p); leg.row = 'e'; }
      occupy(S(bd, leg.col, half(leg.row)), leg.row, leg);
      legs.push(leg);
    }
    record(comp, 'ic', legs, { c0, c1: c0 + hf - 1, pinCount: n });
    boards[bd].icCursor = c0 + hf + 6;
  }

  // ---------- 2. multi-pin / single-pin parts ----------
  for (const comp of parts.filter(c => !isIC(c) && c.legs.length !== 2)) {
    const n = comp.legs.length;
    if (n > COLS) throw new PlanError(`${comp.ref} has ${n} pins — too wide for a breadboard.`);
    let bd = -1, h = 'T', c0 = -1;
    for (const b of boardOrder(comp.legs)) {
      for (const hh of ['T', 'B']) {
        c0 = findRun(b, n, [hh], center(b));
        if (c0 >= 0) { bd = b; h = hh; break; }
      }
      if (bd >= 0) break;
    }
    if (bd < 0) { bd = addBoard(); h = 'T'; c0 = findRun(bd, n, ['T'], 30); }
    const row = h === 'T' ? 'c' : 'h';
    const legs = comp.legs.map((l, i) => {
      const leg = { ...l, bd, col: c0 + i, row };
      occupy(S(bd, leg.col, h), row, leg);
      return leg;
    });
    record(comp, 'inline', legs, { c0, c1: c0 + n - 1 });
  }

  // ---------- 3. two-leg parts ----------
  const WIRE_COST = 14; // price of needing an extra jumper wire
  const pairCost = (a, b) => {
    const d = Math.abs(a.col - b.col);
    return d + (d < 3 ? 15 : 0) + (d > 14 ? (d - 14) * 3 : 0) + (a.half !== b.half ? 25 : 0);
  };
  const cand = l => (l.net ? (netStrips.get(l.net) || []).filter(s => freeRows(s).length >= 3) : []);
  const PREF = { T: ['d', 'c', 'b', 'a', 'e'], B: ['g', 'h', 'i', 'j', 'f'] };

  // Try to place both legs on board bd; returns {s0,s1} or null.
  function tryTwo(bd, l0, l1) {
    const c0 = cand(l0).filter(s => s.bd === bd);
    let c1 = cand(l1).filter(s => s.bd === bd);
    if (l0.net && l0.net === l1.net) c1 = [];
    const options = [];
    for (const a of c0) for (const b of c1) options.push({ cost: pairCost(a, b), s0: a, s1: b });
    for (const a of c0) options.push({ cost: WIRE_COST + Math.abs(a.col - center(bd)) * 0.01, s0: a, s1: null });
    for (const b of c1) options.push({ cost: WIRE_COST + Math.abs(b.col - center(bd)) * 0.01, s0: null, s1: b });
    let s0 = null, s1 = null;
    if (options.length) {
      const best = options.reduce((x, y) => (y.cost < x.cost ? y : x));
      s0 = best.s0; s1 = best.s1;
    }
    if (s0 && !s1) s1 = freshStrip(bd, s0.col, s0.half, [s0.col], [s0]);
    else if (s1 && !s0) s0 = freshStrip(bd, s1.col, s1.half, [s1.col], [s1]);
    else if (!s0 && !s1) {
      s0 = freshStrip(bd, center(bd), 'T', []);
      if (s0) s1 = freshStrip(bd, s0.col, s0.half, [s0.col], [s0]);
    }
    return s0 && s1 ? { s0, s1 } : null;
  }

  const remaining = parts.filter(c => !isIC(c) && c.legs.length === 2);
  while (remaining.length) {
    let bi = 0, bs = -1;
    remaining.forEach((c, i) => {
      const score = c.legs.filter(l => cand(l).length).length;
      if (score > bs) { bs = score; bi = i; }
    });
    const comp = remaining.splice(bi, 1)[0];
    const [l0, l1] = comp.legs;
    let pick = null, bd = -1;
    for (const b of boardOrder(comp.legs)) {
      pick = tryTwo(b, l0, l1);
      if (pick) { bd = b; break; }
    }
    if (!pick) { bd = addBoard(); pick = tryTwo(bd, l0, l1); }
    const { s0, s1 } = pick;
    const f0 = freeRows(s0), f1 = freeRows(s1);
    let r0, r1;
    if (s0.half === s1.half) {
      const common = PREF[s0.half].find(r => f0.includes(r) && f1.includes(r));
      if (common) r0 = r1 = common;
    }
    r0 = r0 || PREF[s0.half].find(r => f0.includes(r));
    r1 = r1 || PREF[s1.half].find(r => f1.includes(r));
    const legs = [{ ...l0, bd, col: s0.col, row: r0 }, { ...l1, bd, col: s1.col, row: r1 }];
    occupy(s0, r0, legs[0]);
    occupy(s1, r1, legs[1]);
    record(comp, 'two', legs);
  }

  // Polarity info for diodes / LEDs / electrolytics
  for (const pl of placements) {
    if (pl.kind !== 'two') continue;
    const idx = pred => pl.legs.findIndex(pred);
    if (pl.family === 'led' || pl.family === 'diode') {
      let a = idx(l => /^a/i.test(l.name)), k = idx(l => /^k/i.test(l.name));
      if (a < 0 && k < 0) a = idx(l => l.pin === '2');
      if (a < 0 && k < 0) a = 1;
      if (a < 0) a = 1 - k;
      if (k < 0) k = 1 - a;
      pl.polar = { pos: a, neg: k, posName: 'anode (+)', negName: 'cathode (−)' };
    } else if (pl.family === 'ecap') {
      let p = idx(l => l.name === '+');
      if (p < 0) p = idx(l => l.pin === '1');
      if (p < 0) p = 0;
      pl.polar = { pos: p, neg: 1 - p, posName: 'positive (+, long leg)', negName: 'negative (−, stripe side)' };
    }
    if (pl.family === 'resistor') pl.bands = resistorBands(pl.value);
  }

  // ---------- 4. wires ----------
  const wires = [];
  const WIRE_ORDER = { T: ['a', 'b', 'c', 'd', 'e'], B: ['j', 'i', 'h', 'g', 'f'] };
  const takeHole = s => {
    const free = freeRows(s);
    const row = WIRE_ORDER[s.half].find(r => free.includes(r));
    if (!row) throw new PlanError(`Column ${s.col} ran out of free holes.`);
    s.used.add(row);
    return { bd: s.bd, col: s.col, row };
  };
  const takeAnyHole = list => takeHole(list.slice().sort((a, b) => freeRows(b).length - freeRows(a).length)[0]);
  const takeRail = (bd, rail, col) => {
    const used = boards[bd].rails[rail].used;
    let best = -1, bestD = Infinity;
    RAIL_COLS.forEach((rc, i) => {
      if (used.has(i)) return;
      const d = Math.abs(rc - col);
      if (d < bestD) { bestD = d; best = i; }
    });
    if (best < 0) throw new PlanError('Power rail is full.');
    used.add(best);
    return { bd, rail, idx: best };
  };
  const takeRailEnd = (bd, rail) => {
    const used = boards[bd].rails[rail].used;
    for (let i = RAIL_COLS.length - 1; i >= 0; i--) if (!used.has(i)) { used.add(i); return { bd, rail, idx: i }; }
    throw new PlanError('Power rail is full.');
  };

  const netNames = [...netStrips.keys()];
  const allPower = netNames.filter(n => netKind(n) === 'power');
  const powerNets = allPower.slice(0, 2); // only two + rails exist; any others are wired like ordinary nets
  const extraPower = allPower.slice(2);
  if (extraPower.length) warnings.push(`${allPower.length} supply voltages (${allPower.map(pretty).join(', ')}) but only two + rails. ${extraPower.map(pretty).join(', ')} ${extraPower.length > 1 ? 'are' : 'is'} wired with jumpers instead — connect that supply to any hole in one of its columns.`);
  const kindOf = n => (extraPower.includes(n) ? 'signal' : netKind(n));
  if (powerNets.length === 2) warnings.push(`Two supply voltages: ${pretty(powerNets[0])} uses the top + rail, ${pretty(powerNets[1])} uses the bottom + rail.`);
  const railFor = (net, h) => {
    if (kindOf(net) === 'gnd') return h === 'T' ? 'T-' : 'B-';
    if (powerNets.length === 1) return h === 'T' ? 'T+' : 'B+';
    return powerNets.indexOf(net) === 0 ? 'T+' : 'B+';
  };

  const netGroups = new Map(); // net -> Map(bd -> strips)
  for (const net of netNames) {
    const groups = new Map();
    for (const s of netStrips.get(net)) {
      if (!groups.has(s.bd)) groups.set(s.bd, []);
      groups.get(s.bd).push(s);
    }
    netGroups.set(net, groups);
    const kind = kindOf(net);
    for (const [bd, list0] of [...groups].sort((a, b) => a[0] - b[0])) {
      const list = list0.slice().sort((a, b) => a.col - b.col || (a.half < b.half ? 1 : -1));
      groups.set(bd, list);
      if (kind !== 'signal') {
        for (const s of list) {
          const hole = takeHole(s);
          wires.push({ net, kind: 'rail', a: hole, b: takeRail(bd, railFor(net, s.half), s.col) });
        }
      } else {
        for (let i = 0; i < list.length - 1; i++) {
          wires.push({ net, kind: 'jumper', a: takeHole(list[i]), b: takeHole(list[i + 1]) });
        }
      }
    }
  }

  // Untangle rail wires: left-to-right strips get left-to-right rail holes.
  boards.forEach((board, bd) => {
    for (const r of Object.keys(board.rails)) {
      const ws = wires.filter(w => w.kind === 'rail' && w.b.bd === bd && w.b.rail === r);
      const idxs = ws.map(w => w.b.idx).sort((x, y) => x - y);
      ws.sort((x, y) => x.a.col - y.a.col);
      ws.forEach((w, i) => { w.b.idx = idxs[i]; });
    }
  });

  // Tie top/bottom rails together on a board when both are used for the same supply.
  const railUsed = (bd, r) => boards[bd].rails[r].used.size > 0;
  const tie = (bd, r1, r2, net) => {
    const u1 = boards[bd].rails[r1].used, u2 = boards[bd].rails[r2].used;
    for (let i = RAIL_COLS.length - 1; i >= 0; i--) {
      if (!u1.has(i) && !u2.has(i)) {
        u1.add(i); u2.add(i);
        wires.push({ net, kind: 'tie', a: { bd, rail: r1, idx: i }, b: { bd, rail: r2, idx: i } });
        return;
      }
    }
  };
  const gndNet = netNames.find(n => netKind(n) === 'gnd');
  boards.forEach((_, bd) => {
    if (railUsed(bd, 'T-') && railUsed(bd, 'B-')) tie(bd, 'T-', 'B-', gndNet);
    if (powerNets.length === 1 && railUsed(bd, 'T+') && railUsed(bd, 'B+')) tie(bd, 'T+', 'B+', powerNets[0]);
  });

  // Cross-board links: signal nets, then supply rails.
  for (const net of netNames) {
    if (kindOf(net) !== 'signal') continue;
    const groups = netGroups.get(net);
    const ids = [...groups.keys()].sort((a, b) => a - b);
    for (let i = 1; i < ids.length; i++) {
      wires.push({ net, kind: 'link', a: takeAnyHole(groups.get(ids[i - 1])), b: takeAnyHole(groups.get(ids[i])) });
    }
  }
  if (boards.length > 1) {
    const railGroups = [];
    if (gndNet) railGroups.push({ net: gndNet, rails: ['B-', 'T-'] });
    if (powerNets.length === 1) railGroups.push({ net: powerNets[0], rails: ['B+', 'T+'] });
    else powerNets.forEach((n, i) => railGroups.push({ net: n, rails: [i === 0 ? 'T+' : 'B+'] }));
    for (const g of railGroups) {
      let prev = null;
      boards.forEach((_, bd) => {
        const r = g.rails.find(x => railUsed(bd, x));
        if (!r) return;
        const here = takeRailEnd(bd, r);
        if (prev) wires.push({ net: g.net, kind: 'tie', a: prev, b: here });
        prev = takeRailEnd(bd, r);
      });
    }
  }

  // ---------- 5. instructions ----------
  const multi = boards.length > 1;
  const hn = h => holeName(h, multi);
  const steps = [];
  const addStep = s => { steps.push({ placements: [], wires: [], ...s }); return steps[steps.length - 1]; };
  const endName = p => (p.rail
    ? `${RAIL_NAMES[p.rail]}${multi ? ` on board ${p.bd + 1}` : ''}`
    : `hole ${hn(p)}`);
  const wireDesc = w => `${endName(w.a)} ↔ ${endName(w.b)}`;
  const legName = l => (l.name ? `pin ${l.pin} (${l.name})` : `pin ${l.pin}`);
  const wireIdx = pred => wires.map((w, i) => (pred(w) ? i : -1)).filter(i => i >= 0);
  const onBoard = pl => (multi ? ` · board ${pl.bd + 1}` : '');

  const railNets = {};
  for (const w of wires) if (w.kind === 'rail') (railNets[w.b.rail] ||= new Set()).add(pretty(w.net));
  const railLines = Object.keys(railNets).map(r => `${RAIL_NAMES[r]}: ${[...railNets[r]].join(', ')}`);
  if (railLines.length || multi) {
    const tieIdx = wireIdx(w => w.kind === 'tie');
    let text = railLines.length
      ? `Wire your power supply to the rails — ${railLines.join('; ')}. Keep the supply switched OFF until the very end.`
      : 'No supply rails are needed for this circuit.';
    if (multi) {
      text += `\nThis circuit needs ${boards.length} breadboards, stacked in the picture. "B2·10d" means board 2, column 10, row d. Connect the supply to board 1 only; the long rail-to-rail jumpers carry power to the other boards.`;
    } else if (tieIdx.length) {
      text += ' The short jumper(s) shown tie the top and bottom rails together (many breadboards split the rails in the middle — if yours does, bridge the gap too).';
    }
    addStep({ type: 'power', title: multi ? `Set up ${boards.length} boards and power rails` : 'Plan your power rails', text, wires: tieIdx });
  }

  const order = placements.map((_, i) => i).sort((a, b) => placements[a].bd - placements[b].bd || a - b);
  for (const pi of order) {
    const pl = placements[pi];
    const lbl = FAMILY_LABEL[pl.family] || 'Part';
    const title = `Place ${pl.ref} · ${pl.value || lbl}${onBoard(pl)}`;
    if (pl.kind === 'ic') {
      const pin1 = pl.legs.find(l => l.pin === '1'), last = pl.legs.find(l => l.pin === String(pl.pinCount));
      addStep({
        type: 'ic', title,
        text: pl.family === 'ic'
          ? `Straddle the centre gap with the notch facing LEFT. Pin 1 (bottom-left) goes in ${hn(pin1)}, pin ${pl.pinCount} (top-left) in ${hn(last)}. Press down evenly.`
          : `This ${pl.pinCount}-pin module straddles the centre gap. Pin 1 (bottom-left) goes in ${hn(pin1)}, pin ${pl.pinCount} (top-left) in ${hn(last)}. Check the pin labels on the module before pressing down.`,
        placements: [pi],
      });
    } else if (pl.kind === 'inline') {
      addStep({
        type: 'part', title,
        text: `Push it in a row of ${pl.legs.length} holes: ${pl.legs.map(l => `${legName(l)} → ${hn(l)}`).join(', ')}. Check the datasheet for which way round it goes.`,
        placements: [pi],
      });
    } else {
      let text = `Legs go in ${hn(pl.legs[0])} and ${hn(pl.legs[1])}.`;
      if (pl.family === 'resistor') text += ` Either way round is fine.` + (pl.bands ? ` Colour bands: ${pl.bands.join(' · ')}.` : '');
      if (pl.polar) text += ` Mind the polarity: ${pl.polar.posName} → ${hn(pl.legs[pl.polar.pos])}, ${pl.polar.negName} → ${hn(pl.legs[pl.polar.neg])}.`;
      if (pl.family === 'cap') text += ' No polarity for this one.';
      addStep({ type: 'part', title, text, placements: [pi] });
    }
  }

  const wireNets = [...new Set(wires.filter(w => w.kind !== 'tie').map(w => w.net))];
  for (const net of wireNets) {
    const idx = wireIdx(w => w.net === net && w.kind !== 'tie');
    const kind = netKind(net);
    addStep({
      type: 'wire',
      title: kind === 'gnd' ? `Wire ground (${pretty(net)})` : kind === 'power' ? `Wire power (${pretty(net)})` : `Jumper for ${pretty(net)}`,
      text: idx.map(i => wireDesc(wires[i])).join('\n'),
      wires: idx,
    });
  }
  addStep({ type: 'done', title: 'Check and power on', text: 'Compare your boards with the picture, look for bent legs and shorts, then switch the supply on.' });

  steps.forEach((s, si) => { s.placements.forEach(i => (placements[i].step = si)); s.wires.forEach(i => (wires[i].step = si)); });

  const stripsByNet = {};
  for (const [n, list] of netStrips) stripsByNet[n] = list.map(s => ({ bd: s.bd, col: s.col, half: s.half }));
  const span = bd => {
    const cols = placements.filter(p => p.bd === bd).flatMap(p => p.legs.map(l => l.col));
    return cols.length ? Math.max(...cols) - Math.min(...cols) + 1 : 0;
  };

  return {
    placements, wires, steps, warnings, skipped, stripsByNet,
    boards: boards.length,
    nets: netNames.map(n => ({ name: n, kind: netKind(n) })),
    stats: { parts: placements.length, wires: wires.length, columns: Math.max(...boards.map((_, bd) => span(bd))), boards: boards.length },
  };
}

// Independent electrical check: build connectivity from holes + wires only,
// and make sure every net is one connected group and no two nets are shorted.
export function verifyPlan(plan) {
  const errors = [];
  const parent = new Map();
  const find = x => { if (!parent.has(x)) parent.set(x, x); let p = parent.get(x); while (p !== parent.get(p)) p = parent.get(p); parent.set(x, p); return p; };
  const union = (a, b) => parent.set(find(a), find(b));
  const nodeOf = p => (p.rail ? `rail:${p.bd}:${p.rail}` : `strip:${p.bd}:${p.col}${half(p.row)}`);
  const holeKey = p => (p.rail ? `rail:${p.bd}:${p.rail}:${p.idx}` : `${p.bd}:${p.col}${p.row}`);

  const seen = new Set();
  const claim = p => { const k = holeKey(p); if (seen.has(k)) errors.push(`Hole ${k} is used twice`); seen.add(k); };
  for (const pl of plan.placements) for (const l of pl.legs) claim(l);
  for (const w of plan.wires) { claim(w.a); claim(w.b); union(nodeOf(w.a), nodeOf(w.b)); }

  const netRoots = new Map();
  for (const pl of plan.placements) for (const l of pl.legs) {
    if (!l.net) continue;
    const r = find(nodeOf(l));
    if (!netRoots.has(l.net)) netRoots.set(l.net, new Set());
    netRoots.get(l.net).add(r);
  }
  const rootOwner = new Map();
  for (const [net, roots] of netRoots) {
    if (roots.size > 1) errors.push(`Net ${pretty(net)} is not fully connected`);
    for (const r of roots) {
      if (rootOwner.has(r) && rootOwner.get(r) !== net) errors.push(`Nets ${pretty(rootOwner.get(r))} and ${pretty(net)} are shorted together`);
      rootOwner.set(r, net);
    }
  }
  return { ok: errors.length === 0, errors };
}
