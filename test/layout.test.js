import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNetlist } from '../src/netlist.js';
import { planBreadboard, verifyPlan, PlanError } from '../src/layout.js';
import { resistorBands, parseOhms } from '../src/parts.js';
import { renderBoard } from '../src/render.js';
import { SAMPLE } from '../src/sample.js';
import { buildBudget, computeTotals, toCsv } from '../src/pricing.js';

// tiny netlist builder: comps = [ref,value,footprint,lib,part,[pins]], nets = {name:[[ref,pin],...]}
function makeNet(comps, nets) {
  const c = comps.map(([r, v, f, l, p]) => `(comp (ref "${r}") (value "${v}") (footprint "${f}") (libsource (lib "${l}") (part "${p}")))`).join('\n');
  const n = Object.entries(nets).map(([name, nodes], i) =>
    `(net (code "${i + 1}") (name "${name}") ${nodes.map(([r, p]) => `(node (ref "${r}") (pin "${p}"))`).join(' ')})`).join('\n');
  return `(export (version "E") (components ${c}) (nets ${n}))`;
}

test('resistor colour codes', () => {
  assert.deepEqual(resistorBands('10k'), ['brown', 'black', 'orange', 'gold']);
  assert.deepEqual(resistorBands('330'), ['orange', 'orange', 'brown', 'gold']);
  assert.deepEqual(resistorBands('4k7'), ['yellow', 'violet', 'red', 'gold']);
  assert.deepEqual(resistorBands('1M'), ['brown', 'black', 'green', 'gold']);
  assert.deepEqual(resistorBands('2.2'), ['red', 'red', 'gold', 'gold']);
  assert.equal(parseOhms('100nF'), null);
});

test('parses the sample netlist', () => {
  const nl = parseNetlist(SAMPLE);
  assert.equal(nl.components.length, 7);
  assert.equal(nl.nets.length, 7);
  assert.equal(nl.components.find(c => c.ref === 'U1').pins.length, 8);
});

test('rejects non-netlists', () => {
  assert.throws(() => parseNetlist('hello'), /not a KiCad netlist|Could not read/);
  assert.throws(() => parseNetlist('(export (components'), /Could not read/);
});

test('555 blinker is electrically correct', () => {
  const plan = planBreadboard(parseNetlist(SAMPLE));
  const v = verifyPlan(plan);
  assert.deepEqual(v.errors, []);
  const u1 = plan.placements.find(p => p.ref === 'U1');
  assert.equal(u1.legs.find(l => l.pin === '1').row, 'f');           // pin 1 bottom-left
  assert.equal(u1.legs.find(l => l.pin === '8').row, 'e');
  assert.equal(u1.legs.find(l => l.pin === '1').col, u1.legs.find(l => l.pin === '8').col);
  assert.equal(plan.placements.length, 7);
  assert.ok(plan.steps.every(s => s.title));
  const svg = renderBoard(plan, { current: 3, showAll: false });
  assert.ok(svg.startsWith('<svg') && svg.includes('U1'));
});

test('two ICs + transistor + pot', () => {
  const dip = 'Package_DIP:DIP-8_W7.62mm';
  const nl = makeNet([
    ['U1', 'LM358', dip, 'Amplifier', 'LM358'], ['U2', 'NE555', dip, 'Timer', 'NE555'],
    ['Q1', '2N3904', 'TO-92', 'Device', 'Q_NPN'], ['RV1', '10k', 'Pot', 'Device', 'R_Potentiometer'],
    ['R1', '4k7', 'R', 'Device', 'R'], ['R2', '1k', 'R', 'Device', 'R'], ['C1', '100nF', 'C', 'Device', 'C'],
    ['D1', '1N4148', 'D', 'Device', 'D'], ['J1', 'Conn', 'PinHeader', 'Connector', 'Conn_01x02'],
  ], {
    GND: [['U1', 4], ['U2', 1], ['Q1', 2], ['C1', 2], ['RV1', 1], ['J1', 2]],
    '+5V': [['U1', 8], ['U2', 8], ['U2', 4], ['R1', 1], ['RV1', 3], ['J1', 1]],
    A: [['U1', 1], ['U2', 3], ['R1', 2], ['Q1', 1]],
    B: [['U1', 2], ['RV1', 2], ['R2', 1]],
    C: [['U1', 3], ['Q1', 3], ['D1', 1], ['C1', 1]],
    D: [['D1', 2], ['R2', 2], ['U2', 2], ['U2', 6]],
  });
  const plan = planBreadboard(parseNetlist(nl));
  assert.deepEqual(verifyPlan(plan).errors, []);
  assert.equal(plan.placements.length, 9);
});

function chain(n) {
  const comps = [], nets = { GND: [[`R0`, 1]] };
  for (let i = 0; i < n; i++) { comps.push([`R${i}`, '1k', 'R', 'Device', 'R']); nets[`n${i}`] = [[`R${i}`, 2], [`R${(i + 1) % n}`, 1]]; }
  nets.GND.push(['R1', 2]); delete nets.n0; delete nets.n1;
  nets.n0 = [['R0', 2], ['R1', 1]];
  return makeNet(comps, nets);
}

test('big circuits spill onto more breadboards and stay correct', () => {
  const plan = planBreadboard(parseNetlist(chain(140)));
  assert.ok(plan.boards >= 2, 'needs several boards');
  assert.deepEqual(verifyPlan(plan).errors, []);
  assert.ok(plan.wires.some(w => w.kind === 'link'), 'signals cross between boards');
  const svg = renderBoard(plan, { current: 0, showAll: true });
  assert.ok(svg.includes('BREADBOARD 2'));
});

test('absurdly large circuit throws PlanError', () => {
  assert.throws(() => planBreadboard(parseNetlist(chain(900))), PlanError);
});

test('budget groups parts, applies spare % and overrides', () => {
  const plan = planBreadboard(parseNetlist(SAMPLE));
  const lines = buildBudget(plan);
  assert.equal(lines.filter(l => !l.extra).reduce((n, l) => n + l.qty, 0), 7);
  assert.equal(lines.find(l => l.key === 'x|boards').qty, 1);
  const base = computeTotals(lines, {}, 0);
  assert.ok(base.total > 5 && base.total < 20, `plausible total, got ${base.total}`);
  const spare = computeTotals(lines, {}, 100);
  assert.ok(spare.total > base.total);
  const ic = lines.find(l => l.type === 'IC');
  assert.ok(computeTotals(lines, { [ic.key]: 10 }, 0).total > base.total + 8);
  assert.match(toCsv(base.rows, base.total), /TOTAL/);
});
