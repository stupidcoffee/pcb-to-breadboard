// Part classification and small helpers (resistor colour codes etc.)

export function componentFamily(c) {
  const prefix = ((c.ref.match(/^[A-Za-z]+/) || [''])[0]).toUpperCase();
  const text = `${c.value} ${c.footprint} ${c.lib} ${c.part}`;
  if (prefix === 'RV' || prefix === 'VR' || /pot/i.test(c.part)) return 'pot';
  if (prefix === 'R') return 'resistor';
  if (prefix === 'CP') return 'ecap';
  if (prefix === 'C') return /\bCP\b|CP_|polari|electro/i.test(text) ? 'ecap' : 'cap';
  if (prefix === 'D') return /led/i.test(text) ? 'led' : 'diode';
  if (prefix === 'LED') return 'led';
  if (prefix === 'L') return 'inductor';
  if (prefix === 'Q') return 'transistor';
  if (prefix === 'SW' || prefix === 'S') return 'switch';
  if (prefix === 'F') return 'fuse';
  if (prefix === 'BZ' || prefix === 'LS') return 'buzzer';
  if (prefix === 'BT') return 'battery';
  if (prefix === 'Y' || prefix === 'X') return 'crystal';
  if (['J', 'P', 'CN', 'K', 'H'].includes(prefix)) return 'connector';
  if (prefix === 'U' || prefix === 'IC') return 'ic';
  if (prefix === 'A' || prefix === 'M') return 'module';
  return 'generic';
}

export const FAMILY_LABEL = {
  resistor: 'Resistor', cap: 'Capacitor', ecap: 'Electrolytic capacitor', led: 'LED', diode: 'Diode',
  inductor: 'Inductor', transistor: 'Transistor', switch: 'Switch', fuse: 'Fuse', buzzer: 'Buzzer',
  battery: 'Battery', module: 'Module', crystal: 'Crystal', connector: 'Connector', ic: 'IC', pot: 'Potentiometer', generic: 'Part',
};

// "4k7" -> 4700, "10k" -> 10000, "330" -> 330, "2.2M" -> 2200000. Returns null if not a resistance.
export function parseOhms(value) {
  const v = String(value).replace(/\s|Ω|ohms?/gi, '');
  let m = v.match(/^(\d+)([kKMGRr])(\d+)$/);
  if (m) {
    const mult = { k: 1e3, K: 1e3, M: 1e6, G: 1e9, R: 1, r: 1 }[m[2]];
    return Number(`${m[1]}.${m[3]}`) * mult;
  }
  m = v.match(/^(\d*\.?\d+)([kKMGRr]?)$/);
  if (m) {
    const mult = { '': 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9, R: 1, r: 1 }[m[2]];
    return Number(m[1]) * mult;
  }
  return null;
}

const BAND = ['black', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'gray', 'white'];
export const BAND_HEX = {
  black: '#1a1a1a', brown: '#7b4a1e', red: '#d62828', orange: '#f77f00', yellow: '#f2c200', green: '#2a9d3f',
  blue: '#1f5fbf', violet: '#7b3fa0', gray: '#8d8d8d', white: '#f4f4f4', gold: '#c9a227', silver: '#c0c0c0',
};

// 4-band colour code, e.g. 10k -> brown, black, orange, gold
export function resistorBands(value) {
  const ohms = parseOhms(value);
  if (!ohms || ohms < 0.1 || ohms > 99e9) return null;
  let exp = Math.floor(Math.log10(ohms)) - 1;
  let digits = Math.round(ohms / 10 ** exp);
  if (digits >= 100) { digits = Math.round(digits / 10); exp += 1; }
  if (digits < 10) { digits *= 10; exp -= 1; }
  const mult = exp === -1 ? 'gold' : exp === -2 ? 'silver' : BAND[exp];
  if (!mult) return null;
  return [BAND[Math.floor(digits / 10)], BAND[digits % 10], mult, 'gold'];
}

export function ledColor(c) {
  const t = `${c.value} ${c.footprint}`.toLowerCase();
  for (const [k, hex] of [['green', '#2fbf4a'], ['blue', '#2a6df4'], ['yellow', '#f5d000'], ['white', '#f2f2f2'], ['orange', '#ff8c00']]) {
    if (t.includes(k)) return hex;
  }
  return '#e51400';
}
