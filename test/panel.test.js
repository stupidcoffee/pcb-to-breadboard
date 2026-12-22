import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseNetlist } from '../src/netlist.js';
import { planBreadboard } from '../src/layout.js';
import { BOARD, colX, rowY, panelControls, renderSheets } from '../src/panel.js';

const load = p => planBreadboard(parseNetlist(readFileSync(new URL(p, import.meta.url), 'utf8')));

test('panel geometry matches a real 830-point board', () => {
  assert.ok(Math.abs(colX(63) - colX(1) - 157.48) < 1e-9);
  assert.ok(Math.abs(rowY('f') - rowY('e') - 7.62) < 1e-9);
  assert.ok(Math.abs(colX(1) + colX(63) - BOARD.w) < 1e-9);
});

test('controls and chips get cut-outs inside the panel', () => {
  const controls = panelControls(load('../samples/555-blinker.net'));
  assert.ok(controls.some(c => c.type === 'chip'));
  assert.ok(controls.some(c => c.type === 'led'));
  assert.ok(!controls.some(c => c.family === 'resistor'));
  for (const c of controls) assert.ok(c.x > 0 && c.x < BOARD.w && c.y > 0 && c.y < BOARD.h, c.ref);
});

test('LED and button holes do not pile up on each other or on chips', () => {
  const controls = panelControls(load('../downloads/drumkid/drumkid.net'));
  for (const a of controls.filter(c => c.movable)) {
    for (const b of controls.filter(c => c !== a && c.bd === a.bd && c.r)) {
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r, `${a.ref} overlaps ${b.ref}`);
    }
  }
});

test('sheets are A4, hold four boards each, and escape labels', () => {
  const plan = load('../samples/555-blinker.net');
  const [page] = renderSheets(plan, { title: '<x>' });
  assert.match(page, /width="210mm" height="297mm"/);
  assert.ok(!page.includes('<X>'));
  assert.equal(renderSheets({ ...plan, boards: 6 }).length, 2);
});
