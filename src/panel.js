// Printable paper faceplate ("modular synth panel") that lies on top of the
// breadboard. All geometry is in millimetres so that printing at 100% lines up
// with a real 830-point board.

import { COLS } from './layout.js';
import { esc } from './render.js';
import { ledColor } from './parts.js';

export const PAGE = { w: 210, h: 297 }; // A4 portrait
export const BOARD = { w: 165.1, h: 54.6 };
export const PER_PAGE = 4;
const PITCH = 2.54;
const COL1 = (BOARD.w - (COLS - 1) * PITCH) / 2;
const MID = BOARD.h / 2;
// Row centres, measured from the middle of the centre gap.
const ROW = Object.fromEntries([
  ...['a', 'b', 'c', 'd', 'e'].map((r, i) => [r, MID - 3.81 - (4 - i) * PITCH]),
  ...['f', 'g', 'h', 'i', 'j'].map((r, i) => [r, MID + 3.81 + i * PITCH]),
]);

export const colX = c => COL1 + (c - 1) * PITCH;
export const rowY = r => ROW[r];

const f = n => Math.round(n * 100) / 100;
const pretty = n => String(n).replace(/^\//, '');

const GENERIC_VALUE = /^(~|R|C|LED|R_POT.*|R_Potentiometer.*|SW_.*|Conn_.*|AudioJack.*|DIN-.*|Battery.*)?$/i;

export function defaultLabel(pl) {
  if (!GENERIC_VALUE.test(pl.value)) return pl.value.slice(0, 12);
  const net = pl.legs.map(l => l.net).find(n => n && !/^(Net-|unconnected)/i.test(pretty(n)) &&
    !/^(GND|VCC|VDD|\+.*|\d+V\d*)$/i.test(pretty(n)));
  return net ? pretty(net).replace(/^DIGITAL_/i, 'DIG ').replace(/^ANALOG_/i, 'AN ').slice(0, 12) : pl.ref;
}

function controlType(pl) {
  if (pl.kind === 'ic') return 'chip';
  if (pl.family === 'pot') return 'knob';
  if (pl.family === 'switch') return /push/i.test(`${pl.value} ${pl.footprint}`) ? 'button' : 'switch';
  if (pl.family === 'led') return 'led';
  if (pl.family === 'connector' || pl.family === 'battery') {
    return /jack|DIN|BNC|RCA/i.test(`${pl.value} ${pl.footprint}`) ? 'jack' : 'header';
  }
  if (pl.family === 'buzzer') return 'speaker';
  return null; // passives stay hidden under the panel
}

// Hole radius to cut, and rough radius of the real part (for clash warnings).
const HOLE_R = { knob: 3.6, button: 2, switch: 2.6, led: 2.6, jack: 3.2, speaker: 5 };
const BODY_R = { knob: 6, button: 3.2, switch: 4.5, led: 2.9, jack: 5, speaker: 6 };

// Everything that needs a hole or window in the panel.
export function panelControls(plan) {
  const out = [];
  for (const pl of plan.placements) {
    const type = controlType(pl);
    if (!type) continue;
    const xs = pl.legs.map(l => colX(l.col)), ys = pl.legs.map(l => rowY(l.row));
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const c = { ref: pl.ref, value: pl.value, family: pl.family, type, bd: pl.bd, x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
    if (type === 'chip') {
      const h = pl.family === 'module' ? 18.5 : y1 - y0 + 2;
      c.rect = { x: x0 - 1.4, y: c.y - h / 2, w: x1 - x0 + 2.8, h };
    } else if (type === 'header') {
      c.rect = { x: x0 - 1.4, y: y0 - 1.4, w: x1 - x0 + 2.8, h: y1 - y0 + 2.8 };
    } else {
      c.r = HOLE_R[type];
      c.movable = pl.kind === 'two'; // flexible legs: the part can stand a bit aside
    }
    c.label = defaultLabel(pl);
    out.push(c);
  }
  spreadOut(out);
  return out;
}

// Is a round control at (x, y) clear of the others' bodies and windows?
function isFree(c, x, y, others) {
  const R = BODY_R[c.type];
  return others.every(o => {
    if (o.bd !== c.bd) return true;
    if (o.r) return Math.hypot(o.x - x, o.y - y) >= R + BODY_R[o.type];
    const dx = x - Math.max(o.rect.x, Math.min(x, o.rect.x + o.rect.w));
    const dy = y - Math.max(o.rect.y, Math.min(y, o.rect.y + o.rect.h));
    return Math.hypot(dx, dy) >= c.r + 0.8;
  });
}

// Move each two-leg control to the free spot nearest to where its legs are.
function spreadOut(controls) {
  const done = controls.filter(c => !c.movable);
  for (const c of controls.filter(x => x.movable)) {
    let best = null, bestD = Infinity;
    for (let x = c.r + 1; x <= BOARD.w - c.r - 1; x += 0.635) {
      for (let y = 8 + c.r; y <= BOARD.h - c.r - 1; y += 0.635) {
        const d = Math.hypot(x - c.x, y - c.y);
        if (d < bestD && isFree(c, x, y, done)) { best = { x, y }; bestD = d; }
      }
    }
    if (isFree(c, c.x, c.y, done)) bestD = 0;
    else if (best) Object.assign(c, best);
    c.moved = bestD > 2.54 && bestD < Infinity;
    done.push(c);
  }
}

// Pairs of round controls whose real bodies would collide on the board.
export function panelClashes(controls) {
  const round = controls.filter(c => c.r);
  const out = [];
  for (let i = 0; i < round.length; i++) {
    for (let j = i + 1; j < round.length; j++) {
      const a = round[i], b = round[j];
      if (a.bd === b.bd && Math.hypot(a.x - b.x, a.y - b.y) < BODY_R[a.type] + BODY_R[b.type]) out.push([a.ref, b.ref]);
    }
  }
  return out;
}

const boxOf = c => c.rect || { x: c.x - c.r - 0.6, y: c.y - c.r - 0.6, w: 2 * c.r + 1.2, h: 2 * c.r + 1.2 };
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

// Put each label where it covers the least of other labels and cut-outs.
function placeLabels(controls, texts) {
  const taken = [{ x: 0, y: 0, w: BOARD.w, h: 7 }, ...controls.map(boxOf)];
  return controls.map((c, i) => {
    const size = 2.2, w = texts[i].length * size * 0.66 + 1.6, h = size + 1;
    const b = boxOf(c);
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const spots = [];
    for (const gap of [0.6, 3.6, 7]) {
      spots.push({ x: cx - w / 2, y: b.y + b.h + gap }, { x: cx - w / 2, y: b.y - gap - h },
        { x: b.x + b.w + gap, y: cy - h / 2 }, { x: b.x - gap - w, y: cy - h / 2 });
      for (const x of [b.x + b.w, b.x - w]) spots.push({ x, y: b.y + b.h + gap }, { x, y: b.y - gap - h }); // diagonals
    }
    let best, bestCost = Infinity;
    spots.forEach((s, k) => {
      const box = { x: Math.min(Math.max(s.x, 0.8), BOARD.w - w - 0.8), y: Math.min(Math.max(s.y, 0.8), BOARD.h - h - 0.8), w, h };
      const cost = taken.reduce((sum, t) => sum + overlap(box, t), 0) * 100 + k;
      if (cost < bestCost) { bestCost = cost; best = box; }
    });
    // Still covering something: take the nearest completely clear spot, if one is close.
    if (bestCost >= 100) {
      let near = 14;
      for (let x = 0.8; x <= BOARD.w - w - 0.8; x += 0.8) {
        for (let y = 7.2; y <= BOARD.h - h - 0.8; y += 0.8) {
          const d = Math.hypot(x + w / 2 - cx, y + h / 2 - cy);
          if (d < near && !taken.some(t => overlap({ x, y, w, h }, t) > 0)) { near = d; best = { x, y, w, h }; }
        }
      }
    }
    taken.push(best);
    return { ...best, size };
  });
}

const THEMES = {
  dark: { bg: '#141414', fg: '#f4f4f4', soft: '#9a9a9a', plate: '#f4f4f4', plateFg: '#141414' },
  light: { bg: '#ffffff', fg: '#111111', soft: '#777777', plate: '#111111', plateFg: '#ffffff' },
};

const text = (x, y, s, size, fill, extra = '') =>
  `<text x="${f(x)}" y="${f(y)}" font-size="${size}" fill="${fill}" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-weight="700" ${extra}>${esc(s)}</text>`;

// White hole with a dashed cut line.
const hole = (x, y, r) => `<circle cx="${f(x)}" cy="${f(y)}" r="${r}" fill="#fff" stroke="#888" stroke-width=".25" stroke-dasharray=".8 .5"/>` +
  `<path d="M${f(x - 0.7)} ${f(y)}h1.4M${f(x)} ${f(y - 0.7)}v1.4" stroke="#888" stroke-width=".15"/>`;
const win = r => `<rect x="${f(r.x)}" y="${f(r.y)}" width="${f(r.w)}" height="${f(r.h)}" rx=".8" fill="#fff" stroke="#888" stroke-width=".25" stroke-dasharray=".8 .5"/>`;

function drawControl(c, t, room) {
  const { x, y } = c;
  let s = '';
  switch (c.type) {
    case 'knob': {
      const R = Math.max(c.r + 1, Math.min(7.5, room));
      for (let i = 0; i <= 10; i++) {
        const a = (135 + i * 27) * Math.PI / 180;
        s += `<line x1="${f(x + Math.cos(a) * (R - 1.3))}" y1="${f(y + Math.sin(a) * (R - 1.3))}" x2="${f(x + Math.cos(a) * R)}" y2="${f(y + Math.sin(a) * R)}" stroke="${t.fg}" stroke-width="${i % 5 ? 0.25 : 0.5}"/>`;
      }
      return s + hole(x, y, c.r);
    }
    case 'jack': {
      const R = c.r + 1.5;
      const pts = Array.from({ length: 6 }, (_, i) => `${f(x + Math.cos(i * Math.PI / 3) * R)},${f(y + Math.sin(i * Math.PI / 3) * R)}`).join(' ');
      return `<polygon points="${pts}" fill="none" stroke="${t.fg}" stroke-width=".5"/>` + hole(x, y, c.r);
    }
    case 'led':
      return `<circle cx="${f(x)}" cy="${f(y)}" r="${c.r + 0.8}" fill="none" stroke="${ledColor(c)}" stroke-width="1"/>` + hole(x, y, c.r);
    case 'button':
      return `<circle cx="${f(x)}" cy="${f(y)}" r="${c.r + 1.2}" fill="none" stroke="${t.fg}" stroke-width=".6"/>` + hole(x, y, c.r);
    case 'switch':
      return `<rect x="${f(x - c.r - 1)}" y="${f(y - c.r - 1)}" width="${f(2 * c.r + 2)}" height="${f(2 * c.r + 2)}" rx="1.5" fill="none" stroke="${t.fg}" stroke-width=".4"/>` + hole(x, y, c.r);
    case 'speaker':
      return `<circle cx="${f(x)}" cy="${f(y)}" r="${c.r + 0.8}" fill="none" stroke="${t.fg}" stroke-width=".4"/>` + hole(x, y, c.r);
    default:
      return `<rect x="${f(c.rect.x - 0.6)}" y="${f(c.rect.y - 0.6)}" width="${f(c.rect.w + 1.2)}" height="${f(c.rect.h + 1.2)}" rx="1" fill="none" stroke="${t.fg}" stroke-width=".4"/>` + win(c.rect);
  }
}

// One board's faceplate as an SVG group, origin at its top-left corner.
export function renderPanel(plan, bd, { title = 'MODULE', labels = {}, theme = 'dark' } = {}) {
  const t = THEMES[theme] || THEMES.dark;
  const controls = panelControls(plan).filter(c => c.bd === bd);
  const texts = controls.map(c => String(labels[c.ref] ?? c.label).toUpperCase());
  const spots = placeLabels(controls, texts);
  let s = `<rect width="${BOARD.w}" height="${BOARD.h}" rx="1.5" fill="${t.bg}" stroke="#000" stroke-width=".25"/>`;
  s += `<line x1="3" y1="6.6" x2="${BOARD.w - 3}" y2="6.6" stroke="${t.fg}" stroke-width=".35"/>`;
  const name = plan.boards > 1 ? `${title} · ${bd + 1}/${plan.boards}` : title;
  s += text(BOARD.w / 2, 4.9, name.toUpperCase(), 3.6, t.fg, 'letter-spacing="1"');
  // corner "screws", purely decorative
  for (const x of [3.2, BOARD.w - 3.2]) for (const y of [3.4, BOARD.h - 3.4]) {
    s += `<circle cx="${f(x)}" cy="${f(y)}" r="1.4" fill="none" stroke="${t.soft}" stroke-width=".35"/><path d="M${f(x - 0.9)} ${f(y + 0.9)}l1.8 -1.8" stroke="${t.soft}" stroke-width=".35"/>`;
  }
  for (const c of controls) {
    const room = Math.min(...controls.filter(o => o !== c).map(o => Math.hypot(o.x - c.x, o.y - c.y) - (o.r || 1.5)), 99);
    s += drawControl(c, t, room);
  }
  controls.forEach((c, i) => {
    const b = spots[i];
    const plate = c.type === 'jack'; // inverted label marks patch points
    if (plate) s += `<rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" rx=".6" fill="${t.plate}"/>`;
    s += text(b.x + b.w / 2, b.y + b.h / 2 + b.size * 0.36, texts[i], b.size, plate ? t.plateFg : t.fg);
  });
  return `<g class="faceplate">${s}</g>`;
}

// Complete A4 pages (SVG strings) at true size.
export function renderSheets(plan, opts = {}) {
  const boards = plan.boards || 1;
  const pages = Math.ceil(boards / PER_PAGE);
  const left = (PAGE.w - BOARD.w) / 2;
  return Array.from({ length: pages }, (_, p) => {
    let s = `<rect width="${PAGE.w}" height="${PAGE.h}" fill="#fff"/>`;
    s += text(PAGE.w / 2, 12, 'Print at 100% / "Actual size" (not "Fit to page"). Cut the outline, then cut out the dashed holes.', 3.2, '#000');
    for (let k = 0; k < PER_PAGE && p * PER_PAGE + k < boards; k++) {
      const top = 24 + k * (BOARD.h + 8);
      // crop marks
      for (const [x, dx] of [[left, -1], [left + BOARD.w, 1]]) for (const [y, dy] of [[top, -1], [top + BOARD.h, 1]]) {
        s += `<path d="M${f(x + dx)} ${f(y)}h${dx * 5}M${f(x)} ${f(y + dy)}v${dy * 3}" stroke="#000" stroke-width=".2" fill="none"/>`;
      }
      s += `<g transform="translate(${f(left)} ${f(top)})">${renderPanel(plan, p * PER_PAGE + k, opts)}</g>`;
    }
    s += `<path d="M${left} 281h100M${left} 278v6M${left + 100} 278v6" stroke="#000" stroke-width=".3" fill="none"/>`;
    s += text(left + 50, 288, 'Scale check: this line must measure exactly 100 mm', 3, '#000');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE.w}mm" height="${PAGE.h}mm" viewBox="0 0 ${PAGE.w} ${PAGE.h}">${s}</svg>`;
  });
}
