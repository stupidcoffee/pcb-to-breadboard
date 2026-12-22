import { parseNetlist } from './netlist.js';
import { planBreadboard, verifyPlan, PlanError, holeName } from './layout.js';
import { renderBoard, esc, W } from './render.js';
import { FAMILY_LABEL } from './parts.js';
import { renderSheets, panelControls, panelClashes } from './panel.js';
import { SAMPLE } from './sample.js';
import { buildBudget, computeTotals, money, toCsv } from './pricing.js';

const $ = id => document.getElementById(id);
let lines = [], prices = {}, lastRows = [], lastTotal = 0;
let panelNames = {};
let plan = null, cur = 0, zoom = 1.5, showAll = false, hiNet = '';

function load(text, name) {
  try {
    const p = planBreadboard(parseNetlist(text));
    p.check = verifyPlan(p);
    plan = p; cur = 0; hiNet = ''; showAll = false; $('showAll').checked = false;
    $('net').innerHTML = '<option value="">none</option>' +
      plan.nets.map(n => `<option value="${esc(n.name)}">${esc(n.name.replace(/^\//, ''))}</option>`).join('');
    status(name);
    lines = buildBudget(plan); prices = {};
    $('empty').hidden = true; $('app').hidden = false;
    drawAll();
    setupPanel(name);
  } catch (e) {
    plan = null;
    $('app').hidden = true; $('empty').hidden = false; $('steps').innerHTML = '';
    $('status').innerHTML = `<div class="tile-msg err"><b>Couldn't build a layout.</b><br>${esc(e.message)}</div>`;
  }
}

function status(name) {
  const s = plan.stats;
  let html = `<div class="stats"><div class="stat"><b>${s.parts}</b><span>parts</span></div>` +
    `<div class="stat"><b>${s.wires}</b><span>jumper wires</span></div><div class="stat"><b>${s.boards > 1 ? s.boards : s.columns}</b><span>${s.boards > 1 ? 'breadboards' : 'columns used'}</span></div></div>`;
  html += plan.check.ok
    ? `<div class="tile-msg ok"><b>Verified.</b> Every connection in ${esc(name)} is wired and nothing is shorted.</div>`
    : `<div class="tile-msg err"><b>Layout check failed:</b><br>${plan.check.errors.map(esc).join('<br>')}</div>`;
  for (const w of plan.warnings) html += `<div class="tile-msg warn">${esc(w)}</div>`;
  if (plan.skipped.length) html += `<div class="tile-msg warn">Ignored (not connected): ${plan.skipped.map(esc).join(', ')}</div>`;
  $('status').innerHTML = html;
}

function drawAll() {
  $('steps').innerHTML = plan.steps.map((s, i) =>
    `<li data-i="${i}" class="${s.type}"><div class="n">${i + 1}</div><div class="t"><b>${esc(s.title)}</b></div></li>`).join('');
  drawStep();
  const rows = plan.placements.map(p => {
    const multi = plan.boards > 1;
    const where = p.kind === 'ic' ? `${holeName(p.legs.find(l => l.pin === '1'), multi)} → ${holeName(p.legs.find(l => l.pin === String(p.pinCount)), multi)}`
      : p.legs.map(l => holeName(l, multi)).join(', ');
    return `<tr><td>${esc(p.ref)}</td><td>${esc(FAMILY_LABEL[p.family] || '')}</td><td>${esc(p.value)}</td><td>${esc(where)}</td></tr>`;
  }).join('');
  $('bom').innerHTML = `<tr><th>Ref</th><th>Type</th><th>Value</th><th>Holes</th></tr>${rows}`;
  drawBudget();
}

function setupPanel(name) {
  panelNames = {};
  $('panelTitle').value = name.replace(/\.[^.]*$/, '').slice(0, 30);
  const controls = panelControls(plan);
  $('panelLabels').innerHTML = controls.map(c =>
    `<label>${esc(c.ref)}<input type="text" maxlength="12" data-ref="${esc(c.ref)}" value="${esc(c.label)}"></label>`).join('');
  const clashes = panelClashes(controls);
  const moved = controls.filter(c => c.moved).map(c => c.ref);
  $('panelMsg').innerHTML =
    (moved.length ? `<div class="tile-msg warn">To give each one room, the holes for ${esc(moved.join(', '))} are offset from their legs. Bend the legs (or add short leads) so the part comes up through its hole.</div>` : '') +
    (clashes.length ? `<div class="tile-msg warn">These parts sit closer together than their real size, so you may need to move one (or mount it off the board): ${clashes.map(p => esc(p.join(' + '))).join(', ')}.</div>` : '');
  drawPanel();
}

const sheets = () => renderSheets(plan, { title: $('panelTitle').value, theme: $('panelTheme').value, labels: panelNames });
function drawPanel() { $('panelPreview').innerHTML = sheets().join(''); }

$('panelTitle').oninput = drawPanel;
$('panelTheme').onchange = drawPanel;
$('panelLabels').addEventListener('input', e => { panelNames[e.target.dataset.ref] = e.target.value; drawPanel(); });
$('printPanel').onclick = () => {
  $('printArea').innerHTML = sheets().join('');
  // Only while printing the panel: hide the app and use borderless A4.
  const style = document.createElement('style');
  style.textContent = '@page { size: A4 portrait; margin: 0; }';
  document.head.appendChild(style);
  document.body.classList.add('printing-panel');
  addEventListener('afterprint', () => { style.remove(); document.body.classList.remove('printing-panel'); }, { once: true });
  print();
};

const searchUrl = q => `https://www.mouser.com/c/?q=${encodeURIComponent(q)}`;

function drawBudget() {
  $('budgetTable').innerHTML = '<tr><th>Part</th><th>Refs</th><th class="num">Need</th><th class="num">Buy</th><th class="num">Unit $</th><th class="num">Total</th><th></th></tr>' +
    lines.map(l => `<tr data-k="${esc(l.key)}"><td>${esc(l.type)}${l.value ? ' · ' + esc(l.value) : ''}</td><td>${esc(l.refs.join(' '))}</td>` +
      `<td class="num">${l.qty}</td><td class="num buy"></td>` +
      `<td class="num"><input type="number" min="0" step="0.01" data-k="${esc(l.key)}" value="${l.unit.toFixed(2)}"></td>` +
      `<td class="num tot"></td><td><a href="${esc(searchUrl(l.search))}" target="_blank" rel="noopener noreferrer">search</a></td></tr>`).join('');
  recalc();
}

function recalc() {
  const spare = Math.max(0, Number($('spare').value) || 0);
  const { rows, total } = computeTotals(lines, prices, spare);
  lastRows = rows; lastTotal = total;
  for (const r of rows) {
    const tr = $('budgetTable').querySelector(`tr[data-k="${CSS.escape(r.key)}"]`);
    if (!tr) continue;
    tr.querySelector('.buy').textContent = r.buyQty;
    tr.querySelector('.tot').textContent = money(r.total);
  }
  $('total').textContent = money(total);
  const limit = Number($('limit').value);
  $('limitMsg').innerHTML = limit > 0
    ? (total <= limit
      ? `<div class="tile-msg ok"><b>Within budget.</b> ${money(limit - total)} to spare.</div>`
      : `<div class="tile-msg err"><b>Over budget by ${money(total - limit)}.</b> Biggest costs are at the top of the table.</div>`)
    : '';
}

$('budgetTable').addEventListener('input', e => {
  const k = e.target.dataset.k;
  if (!k) return;
  const v = parseFloat(e.target.value);
  if (Number.isFinite(v) && v >= 0) prices[k] = v; else delete prices[k];
  recalc();
});
$('spare').oninput = recalc;
$('limit').oninput = recalc;
$('csv').onclick = () => {
  const blob = new Blob([toCsv(lastRows, lastTotal)], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'breadboard-budget.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

function drawStep() {
  const step = plan.steps[cur];
  [...$('steps').children].forEach((li, i) => {
    li.classList.toggle('active', i === cur);
    li.classList.toggle('past', i < cur);
  });
  $('info').innerHTML = `<h3>Step ${cur + 1} of ${plan.steps.length} · ${esc(step.title)}</h3><p>${esc(step.text)}</p>`;
  $('prev').disabled = cur === 0;
  $('next').disabled = cur === plan.steps.length - 1;
  $('board').innerHTML = renderBoard(plan, { current: cur, showAll, hiNet });
  applyZoom();
  const li = $('steps').children[cur];
  if (li) li.scrollIntoView({ block: 'nearest' });
  const target = $('board').querySelector('.cur');
  if (target) {
    const wrap = $('board'), r = target.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
    wrap.scrollLeft += r.left + r.width / 2 - (wr.left + wr.width / 2);
    wrap.scrollTop += r.top + r.height / 2 - (wr.top + wr.height / 2);
  }
}

function applyZoom() {
  const svg = $('board').querySelector('svg');
  if (svg) svg.setAttribute('width', Math.round(W * zoom));
  if (svg) svg.removeAttribute('height');
}

function go(i) {
  if (!plan) return;
  cur = Math.max(0, Math.min(plan.steps.length - 1, i));
  drawStep();
}

$('steps').addEventListener('click', e => { const li = e.target.closest('li'); if (li) go(Number(li.dataset.i)); });
$('prev').onclick = () => go(cur - 1);
$('next').onclick = () => go(cur + 1);
$('showAll').onchange = e => { showAll = e.target.checked; drawStep(); };
$('net').onchange = e => { hiNet = e.target.value; drawStep(); };
$('zoomIn').onclick = () => { zoom = Math.min(2.5, zoom * 1.25); applyZoom(); };
$('zoomOut').onclick = () => { zoom = Math.max(0.4, zoom / 1.25); applyZoom(); };
document.addEventListener('keydown', e => {
  if (/select|input|textarea/i.test(e.target.tagName)) return;
  if (e.key === 'ArrowRight') go(cur + 1);
  if (e.key === 'ArrowLeft') go(cur - 1);
});

async function loadFile(file) { if (file) load(await file.text(), file.name); }
$('file').onchange = e => { loadFile(e.target.files[0]); e.target.value = ''; };
$('sample').onclick = () => load(SAMPLE, '555-blinker.net');
let dragDepth = 0;
addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; document.body.classList.add('drag'); });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('drag'); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; document.body.classList.remove('drag'); loadFile(e.dataTransfer.files[0]); });

// ?demo loads the built-in sample (optionally &step=N) — handy for links and screenshots.
const q = new URLSearchParams(location.search);
if (q.has('demo')) { load(SAMPLE, '555-blinker.net'); if (q.has('step')) go(Number(q.get('step')) - 1); }
