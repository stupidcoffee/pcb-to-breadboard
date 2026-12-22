// SVG breadboard renderer (pure string output, no DOM needed).

import { COLS, TOP_ROWS, BOT_ROWS, RAIL_COLS, netKind, holeName } from './layout.js';
import { BAND_HEX, ledColor } from './parts.js';

export const PITCH = 18;
export const X0 = 52;
const ROW_Y = { a: 96, b: 114, c: 132, d: 150, e: 168, f: 208, g: 226, h: 244, i: 262, j: 280 };
const RAIL_Y = { 'T+': 34, 'T-': 54, 'B+': 326, 'B-': 346 };
export const W = X0 * 2 + (COLS - 1) * PITCH;
export const H = 380;
export const GAP = 36;
const offY = bd => (bd || 0) * (H + GAP);

export const holeX = c => X0 + (c - 1) * PITCH;
const holeXY = h => ({ x: holeX(h.col), y: ROW_Y[h.row] });
const railXY = (r, i) => ({ x: holeX(RAIL_COLS[i]), y: RAIL_Y[r] });
const pt = p => { const q = p.rail ? railXY(p.rail, p.idx) : holeXY(p); return { x: q.x, y: q.y + offY(p.bd) }; };

const SIGNAL_COLORS = ['#0078d7', '#00a300', '#ff8c00', '#a200ff', '#00aba9', '#d80073', '#c9a800', '#825a2c', '#4a6572'];
export function wireColor(plan, net) {
  const kind = netKind(net);
  if (kind === 'gnd') return '#1d1d1d';
  if (kind === 'power') return '#e51400';
  const signals = plan.nets.filter(n => n.kind === 'signal').map(n => n.name);
  return SIGNAL_COLORS[Math.max(0, signals.indexOf(net)) % SIGNAL_COLORS.length];
}

export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f = n => Math.round(n * 10) / 10;

function drawBoard(plan, hiNet, bd) {
  const out = [];
  out.push(`<rect x="8" y="8" width="${W - 16}" height="${H - 16}" rx="4" fill="#e6e3dc"/>`);
  out.push(`<rect x="8" y="${ROW_Y.e + 14}" width="${W - 16}" height="${ROW_Y.f - ROW_Y.e - 28}" fill="#cfcbc1"/>`);
  // rail colour guides
  for (const [r, y] of Object.entries(RAIL_Y)) {
    const plus = r.endsWith('+');
    const gy = r[0] === 'T' ? y - 10 : y + 10;
    out.push(`<rect x="${X0 - 14}" y="${gy - 1.5}" width="${W - 2 * X0 + 28}" height="3" fill="${plus ? '#e51400' : '#0078d7'}"/>`);
    out.push(`<text x="26" y="${y + 4}" class="lbl" text-anchor="middle" fill="${plus ? '#e51400' : '#0078d7'}" font-weight="700">${plus ? '+' : '−'}</text>`);
    out.push(`<text x="${W - 26}" y="${y + 4}" class="lbl" text-anchor="middle" fill="${plus ? '#e51400' : '#0078d7'}" font-weight="700">${plus ? '+' : '−'}</text>`);
  }
  // strips
  for (let c = 1; c <= COLS; c++) {
    out.push(`<rect x="${holeX(c) - 8}" y="${ROW_Y.a - 9}" width="16" height="${ROW_Y.e - ROW_Y.a + 18}" fill="#d9d5cc"/>`);
    out.push(`<rect x="${holeX(c) - 8}" y="${ROW_Y.f - 9}" width="16" height="${ROW_Y.j - ROW_Y.f + 18}" fill="#d9d5cc"/>`);
  }
  // net highlight
  if (hiNet && plan.stripsByNet[hiNet]) {
    const colr = wireColor(plan, hiNet);
    for (const s of plan.stripsByNet[hiNet].filter(x => x.bd === bd)) {
      const [r0, r1] = s.half === 'T' ? ['a', 'e'] : ['f', 'j'];
      out.push(`<rect x="${holeX(s.col) - 8}" y="${ROW_Y[r0] - 9}" width="16" height="${ROW_Y[r1] - ROW_Y[r0] + 18}" fill="${colr}" opacity=".5"/>`);
    }
  }
  // holes
  const hole = (x, y) => `<rect x="${f(x - 2.5)}" y="${f(y - 2.5)}" width="5" height="5" fill="#33312d"/>`;
  for (let c = 1; c <= COLS; c++) for (const r of [...TOP_ROWS, ...BOT_ROWS]) out.push(hole(holeX(c), ROW_Y[r]));
  for (const r of Object.keys(RAIL_Y)) RAIL_COLS.forEach((_, i) => { const p = railXY(r, i); out.push(hole(p.x, p.y)); });
  // labels
  for (const r of [...TOP_ROWS, ...BOT_ROWS]) {
    out.push(`<text x="30" y="${ROW_Y[r] + 3.5}" class="lbl" text-anchor="middle">${r}</text><text x="${W - 30}" y="${ROW_Y[r] + 3.5}" class="lbl" text-anchor="middle">${r}</text>`);
  }
  for (let c = 1; c <= COLS; c++) {
    if (c === 1 || c % 5 === 0) {
      out.push(`<text x="${holeX(c)}" y="${ROW_Y.a - 14}" class="lbl" text-anchor="middle">${c}</text>`);
      out.push(`<text x="${holeX(c)}" y="${ROW_Y.j + 22}" class="lbl" text-anchor="middle">${c}</text>`);
    }
  }
  if (plan.boards > 1) out.push(`<text x="${W / 2}" y="22" class="lbl" font-size="13" text-anchor="middle">BREADBOARD ${bd + 1}</text>`);
  return `<g transform="translate(0 ${offY(bd)})">${out.join('')}</g>`;
}

function label(x, y, text) {
  return `<text x="${f(x)}" y="${f(y)}" class="part-lbl" text-anchor="middle">${esc(text)}</text>`;
}

function polarMarks(pl) {
  if (!pl.polar) return '';
  const p = holeXY(pl.legs[pl.polar.pos]), n = holeXY(pl.legs[pl.polar.neg]);
  return `<text x="${f(p.x)}" y="${f(p.y - 8)}" class="mark" fill="#e51400" text-anchor="middle">+</text>` +
    `<text x="${f(n.x)}" y="${f(n.y - 8)}" class="mark" fill="#0078d7" text-anchor="middle">−</text>`;
}

function drawTwo(pl, cur) {
  const a = holeXY(pl.legs[0]), b = holeXY(pl.legs[1]);
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
  const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const pref = { resistor: 36, diode: 28, led: 18, cap: 16, ecap: 28, inductor: 30 }[pl.family] ?? 26;
  const L = Math.max(12, Math.min(pref, d - 8));
  let body = '';
  switch (pl.family) {
    case 'resistor': {
      body = `<rect x="${-L / 2}" y="-5" width="${L}" height="10" rx="4" fill="#d9b878"/>`;
      if (pl.bands) {
        const xs = [0.2, 0.34, 0.48, 0.78];
        pl.bands.forEach((c, i) => { body += `<rect x="${f(-L / 2 + L * xs[i] - 1.5)}" y="-5" width="3" height="10" fill="${BAND_HEX[c]}"/>`; });
      }
      break;
    }
    case 'cap': body = `<circle r="7.5" fill="#e8a317"/><circle r="7.5" fill="none" stroke="#b97f00" stroke-width="1"/>`; break;
    case 'ecap': {
      const negRight = pl.polar && pl.polar.neg === 1;
      body = `<rect x="${-L / 2}" y="-7.5" width="${L}" height="15" rx="3" fill="#1f3b73"/>` +
        `<rect x="${negRight ? L / 2 - 8 : -L / 2}" y="-7.5" width="8" height="15" fill="#c9d4e8"/>`;
      break;
    }
    case 'led': body = `<circle r="9" fill="${ledColor(pl)}" stroke="#00000055" stroke-width="1"/><circle cx="-2.5" cy="-3" r="2.5" fill="#ffffff88"/>`; break;
    case 'diode': {
      const cathRight = pl.polar && pl.polar.neg === 1;
      body = `<rect x="${-L / 2}" y="-5" width="${L}" height="10" rx="2" fill="#222"/>` +
        `<rect x="${cathRight ? L / 2 - 6 : -L / 2 + 2}" y="-5" width="4" height="10" fill="#d8d8d8"/>`;
      break;
    }
    default: body = `<rect x="${-L / 2}" y="-6" width="${L}" height="12" rx="2" fill="#8c8c8c"/>`;
  }
  const legs = `<line x1="${f(a.x)}" y1="${f(a.y)}" x2="${f(b.x)}" y2="${f(b.y)}" stroke="#9a9a9a" stroke-width="2.6" stroke-linecap="round"/>`;
  return legs + `<g transform="translate(${f(mx)} ${f(my)}) rotate(${f(ang)})">${body}</g>` +
    label(mx, my - 15, cur ? `${pl.ref} ${pl.value}` : pl.ref) + polarMarks(pl);
}

function drawInline(pl, cur) {
  const pts = pl.legs.map(holeXY);
  const x0 = Math.min(...pts.map(p => p.x)) - 9, x1 = Math.max(...pts.map(p => p.x)) + 9;
  const top = pl.legs[0].row <= 'e';
  const y = pts[0].y;
  const by = top ? y - 38 : y + 6;
  let s = pts.map(p => `<line x1="${f(p.x)}" y1="${f(p.y)}" x2="${f(p.x)}" y2="${f(top ? y - 14 : y + 14)}" stroke="#9a9a9a" stroke-width="2.6"/>`).join('');
  s += `<rect x="${f(x0)}" y="${by}" width="${f(x1 - x0)}" height="32" rx="${pl.legs.length <= 3 ? 14 : 3}" fill="#2b2b2b"/>`;
  s += pl.legs.map((l, i) => `<text x="${f(pts[i].x)}" y="${by + 13}" class="pin-lbl" text-anchor="middle" fill="#fff">${esc(l.name && l.name.length <= 4 ? l.name : l.pin)}</text>`).join('');
  s += `<text x="${f((x0 + x1) / 2)}" y="${by + 26}" class="pin-lbl" text-anchor="middle" fill="#ffd54a">${esc(pl.ref)}</text>`;
  return s + (cur ? label((x0 + x1) / 2, top ? by - 4 : by + 44, pl.value) : '');
}

function drawIC(pl) {
  const x0 = holeX(pl.c0) - 11, x1 = holeX(pl.c1) + 11;
  const y0 = ROW_Y.e - 7, y1 = ROW_Y.f + 7, ym = (y0 + y1) / 2;
  let s = `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="3" fill="#232323"/>`;
  s += `<path d="M ${x0} ${ym - 7} a 7 7 0 0 1 0 14" fill="#e6e3dc"/>`;
  s += `<circle cx="${x0 + 12}" cy="${y1 - 8}" r="2.8" fill="#bbb"/>`;
  for (const l of pl.legs) {
    const p = holeXY(l);
    s += `<rect x="${f(p.x - 4)}" y="${f(p.y - 4)}" width="8" height="8" fill="#c9c9c9"/>`;
    const up = l.row === 'e';
    s += `<text x="${f(p.x)}" y="${f(up ? p.y - 8 : p.y + 17)}" class="pin-lbl" text-anchor="middle" fill="#333">${esc(l.pin)}</text>`;
  }
  s += `<text x="${f((x0 + x1) / 2)}" y="${ym - 1}" class="pin-lbl" font-size="11" text-anchor="middle" fill="#fff" font-weight="700">${esc(pl.ref)}</text>`;
  s += `<text x="${f((x0 + x1) / 2)}" y="${ym + 11}" class="pin-lbl" text-anchor="middle" fill="#ddd">${esc(pl.value)}</text>`;
  return s;
}

function drawWire(plan, w, cur) {
  const a = pt(w.a), b = pt(w.b);
  const col = wireColor(plan, w.net);
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len, ny = dx / len;
  if (ny > 0 || (Math.abs(ny) < 0.05 && nx < 0)) { nx = -nx; ny = -ny; }
  const off = w.kind === 'jumper' ? Math.min(26, len * 0.22) * 2 : len * 0.1;
  const cx = (a.x + b.x) / 2 + nx * off, cy = (a.y + b.y) / 2 + ny * off;
  const d = `M ${f(a.x)} ${f(a.y)} Q ${f(cx)} ${f(cy)} ${f(b.x)} ${f(b.y)}`;
  return (cur ? `<path d="${d}" fill="none" stroke="#ffb300" stroke-width="9" stroke-linecap="round" opacity=".55"/>` : '') +
    `<path d="${d}" fill="none" stroke="${col}" stroke-width="3.6" stroke-linecap="round"/>` +
    `<circle cx="${f(a.x)}" cy="${f(a.y)}" r="3.6" fill="${col}"/><circle cx="${f(b.x)}" cy="${f(b.y)}" r="3.6" fill="${col}"/>`;
}

export function renderBoard(plan, { current = 0, showAll = false, hiNet = '' } = {}) {
  const vis = step => showAll || step <= current;
  let parts = '', wires = '';
  plan.placements.forEach((pl, i) => {
    if (!vis(pl.step)) return;
    const isCur = pl.step === current;
    const body = pl.kind === 'ic' ? drawIC(pl) : pl.kind === 'inline' ? drawInline(pl, isCur) : drawTwo(pl, isCur);
    parts += `<g class="part${pl.step === current ? ' cur' : ''}" data-i="${i}" transform="translate(0 ${offY(pl.bd)})">${body}</g>`;
  });
  plan.wires.forEach((w, i) => {
    if (!vis(w.step)) return;
    wires += `<g class="wire${w.step === current ? ' cur' : ''}" data-i="${i}">${drawWire(plan, w, w.step === current)}</g>`;
  });
  const n = plan.boards || 1;
  const totalH = n * H + (n - 1) * GAP;
  const boardsSvg = Array.from({ length: n }, (_, bd) => drawBoard(plan, hiNet, bd)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${totalH}" width="${W}" height="${totalH}" role="img" aria-label="Breadboard layout">${boardsSvg}${parts}${wires}</svg>`;
}

export { holeName };
