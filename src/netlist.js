// KiCad netlist (.net, S-expression "export" format) parser.

function parseSexp(text) {
  let i = 0;
  const n = text.length;
  const skipWs = () => { while (i < n && /\s/.test(text[i])) i++; };

  function node() {
    skipWs();
    if (i >= n) throw new Error('Unexpected end of file');
    if (text[i] === '(') {
      i++;
      const list = [];
      for (;;) {
        skipWs();
        if (i >= n) throw new Error('Unbalanced parentheses in netlist');
        if (text[i] === ')') { i++; return list; }
        list.push(node());
      }
    }
    if (text[i] === '"') {
      i++;
      let s = '';
      while (i < n && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < n) i++;
        s += text[i++];
      }
      i++;
      return s;
    }
    let s = '';
    while (i < n && !/[\s()]/.test(text[i])) s += text[i++];
    if (!s) throw new Error('Unexpected character at position ' + i);
    return s;
  }
  return node();
}

const find = (list, name) => list.find(x => Array.isArray(x) && x[0] === name);
const all = (list, name) => list.filter(x => Array.isArray(x) && x[0] === name);
const val = (list, name) => { const f = list && find(list, name); return f ? f[1] : undefined; };

const pinSort = (a, b) => {
  const na = /^\d+$/.test(a.num), nb = /^\d+$/.test(b.num);
  if (na && nb) return Number(a.num) - Number(b.num);
  return a.num.localeCompare(b.num, undefined, { numeric: true });
};

export function parseNetlist(text) {
  let root;
  try { root = parseSexp(text); } catch (e) { throw new Error('Could not read file: ' + e.message); }
  if (!Array.isArray(root) || root[0] !== 'export') {
    throw new Error('This is not a KiCad netlist. Export one from the schematic editor: File → Export → Netlist.');
  }

  // Pin lists from library symbols (lets us know about unconnected pins).
  const libparts = new Map();
  for (const lp of all(find(root, 'libparts') || [], 'libpart')) {
    const pins = all(find(lp, 'pins') || [], 'pin').map(p => ({ num: val(p, 'num'), name: val(p, 'name') || '' }));
    libparts.set(`${val(lp, 'lib')}:${val(lp, 'part')}`, pins);
  }

  const components = all(find(root, 'components') || [], 'comp').map(c => {
    const ls = find(c, 'libsource');
    const lib = (ls && val(ls, 'lib')) || '';
    const part = (ls && val(ls, 'part')) || '';
    const footprint = val(c, 'footprint') || '';
    const fp = footprint.match(/(?:DIP|PDIP|SOIC|SOP|TSSOP|SSOP|MSOP|SIP)[-_]?(\d+)/i);
    const pins = new Map();
    for (const p of libparts.get(`${lib}:${part}`) || []) {
      if (p.num != null) pins.set(p.num, p.name === '~' ? '' : p.name);
    }
    return { ref: val(c, 'ref') || '?', value: val(c, 'value') || '', footprint, lib, part, fpPins: fp ? Number(fp[1]) : 0, pins };
  });
  const byRef = new Map(components.map(c => [c.ref, c]));

  const nets = all(find(root, 'nets') || [], 'net').map(n => ({
    name: val(n, 'name') || '',
    nodes: all(n, 'node').map(nd => ({
      ref: val(nd, 'ref'), pin: val(nd, 'pin'), func: val(nd, 'pinfunction') || '',
    })),
  }));

  for (const net of nets) {
    for (const nd of net.nodes) {
      const c = byRef.get(nd.ref);
      if (!c) continue;
      if (!c.pins.has(nd.pin) || (!c.pins.get(nd.pin) && nd.func)) c.pins.set(nd.pin, nd.func || c.pins.get(nd.pin) || '');
    }
  }

  for (const c of components) {
    c.pins = [...c.pins].map(([num, name]) => ({ num, name })).sort(pinSort);
  }
  if (!components.length) throw new Error('No components found in this netlist.');
  return { components, nets };
}
