// Parts list + budget. Prices are rough USD hobby-shop ESTIMATES (not live quotes);
// every unit price can be edited in the UI.

import { FAMILY_LABEL } from './parts.js';

export const BREADBOARD_PRICE = 5.0;
export const JUMPER_PRICE = 0.1;
const CHEAP = 0.5; // lines at or below this unit price get the spare-parts allowance

const IC_PRICES = [
  [/555/i, 0.6], [/LM?358|LM324|TL07|NE5532|OPA/i, 0.7], [/6N13|PC817|4N2|4N3/i, 1.8],
  [/74[A-Z]*\d|CD?40\d\d/i, 0.6], [/ATMEGA|ATTINY/i, 3.5], [/LM7[89]|AMS1117|LDO/i, 0.5],
];

export function estimateUnit(pl) {
  const text = `${pl.value} ${pl.footprint}`;
  const n = pl.legs.length;
  switch (pl.family) {
    case 'resistor': return 0.05;
    case 'cap': return 0.1;
    case 'ecap': return 0.15;
    case 'led': return 0.15;
    case 'diode': return 0.1;
    case 'pot': return 1.2;
    case 'switch': return 0.3;
    case 'transistor': return 0.2;
    case 'inductor': return 0.4;
    case 'fuse': return 0.3;
    case 'buzzer': return 0.8;
    case 'battery': return 1.0;
    case 'crystal': return 0.4;
    case 'connector':
      if (/jack|trs|audio/i.test(text)) return 0.8;
      if (/midi|din/i.test(text)) return 1.0;
      return Math.round((0.1 + 0.05 * n) * 100) / 100;
    case 'module':
      if (/nano/i.test(text)) return 6;
      if (/pico/i.test(text)) return 4;
      return 8;
    case 'ic': return (IC_PRICES.find(([re]) => re.test(text)) || [0, 1.5])[1];
    default: return 0.5;
  }
}

// One budget line per distinct part (same type + value + pin count), plus boards and wires.
export function buildBudget(plan) {
  const byKey = new Map();
  for (const pl of plan.placements) {
    const key = `${pl.family}|${pl.value}|${pl.legs.length}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        key, type: FAMILY_LABEL[pl.family] || 'Part', value: pl.value || '', refs: [], qty: 0,
        unit: estimateUnit(pl),
        search: `${pl.value} ${FAMILY_LABEL[pl.family] || ''} ${pl.family === 'ic' || pl.family === 'module' ? '' : 'through hole'}`.trim(),
      });
    }
    const line = byKey.get(key);
    line.refs.push(pl.ref);
    line.qty += 1;
  }
  const lines = [...byKey.values()].sort((a, b) => b.unit * b.qty - a.unit * a.qty);
  lines.push({ key: 'x|boards', type: 'Breadboard', value: '830 points', refs: [], qty: plan.boards || 1, unit: BREADBOARD_PRICE, extra: true, search: '830 point solderless breadboard' });
  lines.push({ key: 'x|wires', type: 'Jumper wires', value: 'male-male', refs: [], qty: plan.wires.length, unit: JUMPER_PRICE, extra: true, search: 'male to male jumper wire kit' });
  return lines;
}

// prices: {key: unit} overrides. spare: percent extra for cheap lines (rounded up).
export function computeTotals(lines, prices = {}, spare = 0) {
  const rows = lines.map(l => {
    const unit = Number.isFinite(prices[l.key]) ? prices[l.key] : l.unit;
    const qty = unit <= CHEAP && !l.extra ? Math.ceil(l.qty * (1 + spare / 100)) : l.qty;
    return { ...l, unit, buyQty: qty, total: Math.round(qty * unit * 100) / 100 };
  });
  const total = Math.round(rows.reduce((s, r) => s + r.total, 0) * 100) / 100;
  return { rows, total };
}

export const money = n => `$${n.toFixed(2)}`;

export function toCsv(rows, total) {
  const q = v => `"${String(v).replace(/"/g, '""')}"`;
  const out = [['Type', 'Value', 'Refs', 'Qty needed', 'Qty to buy', 'Unit price (USD, est.)', 'Line total'].map(q).join(',')];
  for (const r of rows) out.push([r.type, r.value, r.refs.join(' '), r.qty, r.buyQty, r.unit.toFixed(2), r.total.toFixed(2)].map(q).join(','));
  out.push(['TOTAL', '', '', '', '', '', total.toFixed(2)].map(q).join(','));
  return out.join('\n');
}
