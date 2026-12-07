/**
 * The Tools tab's calculators (v3.67.0). The sums are exported for the checks.
 */
import { h, field, row, input, select, status, facts } from './ui.js';

const n = v => { const x = parseFloat(String(v).replace(/,/g, '')); return Number.isFinite(x) ? x : NaN; };
const fmt = (v, d = 2) => Number.isFinite(v) ? (+v.toFixed(d)).toLocaleString(undefined, { maximumFractionDigits: d }) : '–';
const live = (els, fn) => { for (const e of els) { e.addEventListener('input', fn); e.addEventListener('change', fn); } fn(); };

// each unit as [name, how many of the group's base unit it is]
export const UNITS = {
  length: { name: 'Length', units: [['mm', 0.001], ['cm', 0.01], ['m', 1], ['km', 1000], ['inch', 0.0254], ['foot', 0.3048], ['yard', 0.9144], ['mile', 1609.344], ['nautical mile', 1852]] },
  weight: { name: 'Weight', units: [['mg', 1e-6], ['g', 0.001], ['kg', 1], ['tonne', 1000], ['ounce', 0.028349523125], ['pound', 0.45359237], ['stone', 6.35029318]] },
  temperature: { name: 'Temperature', units: [['°C'], ['°F'], ['K']] },
  volume: { name: 'Volume', units: [['ml', 0.001], ['litre', 1], ['m³', 1000], ['teaspoon (US)', 0.00492892159375], ['tablespoon (US)', 0.01478676478125], ['cup (US)', 0.2365882365], ['pint (UK)', 0.56826125], ['pint (US)', 0.473176473], ['gallon (UK)', 4.54609], ['gallon (US)', 3.785411784], ['fl oz (UK)', 0.0284130625], ['fl oz (US)', 0.0295735295625]] },
  area: { name: 'Area', units: [['cm²', 1e-4], ['m²', 1], ['hectare', 1e4], ['km²', 1e6], ['ft²', 0.09290304], ['acre', 4046.8564224], ['mile²', 2589988.110336]] },
  speed: { name: 'Speed', units: [['m/s', 1], ['km/h', 1 / 3.6], ['mph', 0.44704], ['knot', 1852 / 3600]] },
  data: { name: 'Data', units: [['bit', 0.125], ['byte', 1], ['KB', 1e3], ['MB', 1e6], ['GB', 1e9], ['TB', 1e12], ['KiB', 1024], ['MiB', 1048576], ['GiB', 1073741824], ['TiB', 1099511627776]] },
  time: { name: 'Time', units: [['millisecond', 0.001], ['second', 1], ['minute', 60], ['hour', 3600], ['day', 86400], ['week', 604800], ['year (365 days)', 31536000]] },
};
export function convert (group, v, from, to) {
  if (group === 'temperature') { const c = from === '°C' ? v : from === '°F' ? (v - 32) * 5 / 9 : v - 273.15; return to === '°C' ? c : to === '°F' ? c * 9 / 5 + 32 : c + 273.15; }
  const U = UNITS[group].units, a = U.find(u => u[0] === from)[1], b = U.find(u => u[0] === to)[1];
  return v * a / b;
}
export function units (p, ctx) {
  const g = select(Object.entries(UNITS).map(([k, v]) => [k, v.name]), 'length'), v = input('1', { type: 'number' }), from = select([]), out = h('div');
  const fill = () => { from.innerHTML = ''; for (const [u] of UNITS[g.value].units) from.append(h('option', { value: u, text: u })); from.value = UNITS[g.value].units[g.value === 'temperature' ? 0 : Math.min(2, UNITS[g.value].units.length - 1)][0]; };
  const run = () => { out.innerHTML = ''; const x = n(v.value); if (!Number.isFinite(x)) return; out.append(facts(UNITS[g.value].units.filter(u => u[0] !== from.value).map(([u]) => [u, fmt(convert(g.value, x, from.value, u), 6)]))); };
  g.addEventListener('change', fill); fill();
  p.append(row(field('Kind', g), field('Amount', v), field('In', from)), out);
  live([g, v, from], run);
}

export function percent (p, ctx) {
  const a1 = input('15', { type: 'number' }), b1 = input('80', { type: 'number' }), o1 = h('b', { class: 'tl-ans' });
  const a2 = input('12', { type: 'number' }), b2 = input('80', { type: 'number' }), o2 = h('b', { class: 'tl-ans' });
  const a3 = input('80', { type: 'number' }), b3 = input('100', { type: 'number' }), o3 = h('b', { class: 'tl-ans' });
  const run = () => {
    o1.textContent = fmt(n(a1.value) / 100 * n(b1.value), 4);
    o2.textContent = fmt(n(a2.value) / n(b2.value) * 100, 4) + '%';
    const ch = (n(b3.value) - n(a3.value)) / Math.abs(n(a3.value)) * 100; o3.textContent = (ch > 0 ? '+' : '') + fmt(ch, 4) + '%';
  };
  const line = (...k) => h('div', { class: 'tl-sentence' }, ...k);
  p.append(line('What is', a1, '% of', b1, '?', o1), line(a2, 'is what % of', b2, '?', o2), line('From', a3, 'to', b3, 'is a change of', o3));
  live([a1, b1, a2, b2, a3, b3], run);
}

/** A loan's monthly payment, and what is paid in all. */
export function loanPlan (amount, yearlyRate, months) {
  const r = yearlyRate / 100 / 12, pay = r ? amount * r / (1 - Math.pow(1 + r, -months)) : amount / months;
  const years = []; let left = amount, paidInt = 0;
  for (let m = 1; m <= months; m++) { const int = left * r; paidInt += int; left -= pay - int; if (m % 12 === 0 || m === months) years.push({ year: Math.ceil(m / 12), left: Math.max(0, left), interest: paidInt }); }
  return { pay, total: pay * months, interest: pay * months - amount, years };
}
export function loan (p, ctx) {
  const amt = input('250000', { type: 'number', min: 0 }), rate = input('4.2', { type: 'number', min: 0, step: 0.01 }), yrs = input('30', { type: 'number', min: 1, max: 50 }), out = h('div');
  const run = () => {
    out.innerHTML = ''; const A = n(amt.value), R = n(rate.value), M = Math.round(n(yrs.value) * 12); if (!(A > 0 && R >= 0 && M > 0)) return;
    const pl = loanPlan(A, R, M);
    out.append(facts([['Each month', fmt(pl.pay)], ['Paid in all', fmt(pl.total)], ['Of which interest', fmt(pl.interest)]]),
      h('div', { class: 'tl-table' }, h('div', { class: 'tl-tr tl-th' }, h('span', { text: 'After year' }), h('span', { text: 'Still owed' }), h('span', { text: 'Interest so far' })), pl.years.filter((y, i) => i < 5 || y.year % 5 === 0 || i === pl.years.length - 1).map(y => h('div', { class: 'tl-tr' }, h('span', { text: y.year }), h('span', { text: fmt(y.left) }), h('span', { text: fmt(y.interest) })))));
  };
  p.append(row(field('Amount borrowed', amt), field('Interest a year (%)', rate), field('Years', yrs)), out, h('p', { class: 'tl-note', text: 'A fixed rate, paid monthly. Fees and changes in the rate are not counted.' }));
  live([amt, rate, yrs], run);
}

export function margin (p, ctx) {
  const cost = input('40', { type: 'number', min: 0 }), price = input('65', { type: 'number', min: 0 }), want = input('', { type: 'number', placeholder: 'Or a margin you want, in %' }), out = h('div');
  const run = () => {
    out.innerHTML = ''; const c = n(cost.value), w = n(want.value);
    if (Number.isFinite(w) && w < 100 && c > 0) { out.append(facts([['Price for a ' + w + '% margin', fmt(c / (1 - w / 100))], ['Profit on each', fmt(c / (1 - w / 100) - c)], ['Markup', fmt(w / (100 - w) * 100) + '%']])); return; }
    const pr = n(price.value); if (!(c >= 0 && pr > 0)) return;
    out.append(facts([['Profit on each', fmt(pr - c)], ['Margin (profit of the price)', fmt((pr - c) / pr * 100) + '%'], ['Markup (profit of the cost)', c ? fmt((pr - c) / c * 100) + '%' : '–']]));
  };
  p.append(row(field('Cost', cost), field('Price', price)), field('Margin wanted', want, 'Fill this in to find the price instead'), out);
  live([cost, price, want], run);
}

export function roas (p, ctx) {
  const rev = input('5200', { type: 'number', min: 0 }), spend = input('1300', { type: 'number', min: 0 }), mg = input('40', { type: 'number', min: 0, max: 100, placeholder: 'Your margin, in %' }), out = h('div'), say = status();
  const run = () => {
    out.innerHTML = ''; const R = n(rev.value), S = n(spend.value), M = n(mg.value); if (!(R >= 0 && S > 0)) return;
    const x = R / S, be = M > 0 ? 100 / M : NaN;
    out.append(facts([['Return on ad spend', fmt(x) + ' : 1 (' + fmt(x * 100, 0) + '%)'], ['Brought in for each 1 spent', fmt(x)], M > 0 ? ['Break-even ROAS at a ' + M + '% margin', fmt(be) + ' : 1'] : null, M > 0 ? ['Profit after the ads', fmt(R * M / 100 - S)] : null]));
    say.say(M > 0 ? (x >= be ? 'The ads pay for themselves.' : 'At this margin the ads cost more than they bring.') : '', M > 0 ? (x >= be ? 'ok' : 'bad') : '');
  };
  p.append(row(field('Money the ads brought in', rev), field('Spent on the ads', spend)), field('Your margin (%)', mg, 'To know whether it pays: what share of a sale is profit before ads'), say, out);
  live([rev, spend, mg], run);
}

/** Days, weeks, months and working days between two dates (as YYYY-MM-DD). */
export function between (a, b) {
  const d1 = new Date(a + 'T00:00:00'), d2 = new Date(b + 'T00:00:00'); if (isNaN(d1) || isNaN(d2)) return null;
  const [s, e] = d1 <= d2 ? [d1, d2] : [d2, d1];
  const days = Math.round((e - s) / 86400000);
  let months = (e.getFullYear() - s.getFullYear()) * 12 + e.getMonth() - s.getMonth(); if (e.getDate() < s.getDate()) months--;
  const after = new Date(s); after.setMonth(after.getMonth() + months);
  let work = 0; const t = new Date(s); for (let i = 0; i < days && i < 366000; i++) { const dw = t.getDay(); if (dw !== 0 && dw !== 6) work++; t.setDate(t.getDate() + 1); }
  return { days, weeks: Math.floor(days / 7), weekDays: days % 7, months, monthDays: Math.round((e - after) / 86400000), years: Math.floor(months / 12), work };
}
export function dates (p, ctx) {
  const today = new Date().toISOString().slice(0, 10);
  const a = input(today, { type: 'date' }), b = input(new Date(Date.now() + 100 * 86400000).toISOString().slice(0, 10), { type: 'date' }), out = h('div');
  const from = input(today, { type: 'date' }), add = input('90', { type: 'number' }), out2 = h('b', { class: 'tl-ans' });
  const run = () => {
    out.innerHTML = ''; const r = between(a.value, b.value);
    if (r) out.append(facts([['Days', r.days.toLocaleString()], ['Weeks', r.weeks + ' and ' + r.weekDays + ' days'], ['Months', r.months + ' and ' + r.monthDays + ' days'], r.years ? ['Years', r.years + ' and ' + (r.months % 12) + ' months'] : null, ['Working days (Monday to Friday)', r.work.toLocaleString()]]));
    const d = new Date(from.value + 'T00:00:00'); if (!isNaN(d) && Number.isFinite(n(add.value))) { d.setDate(d.getDate() + Math.round(n(add.value))); out2.textContent = d.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }); }
  };
  p.append(row(field('From', a), field('To', b)), out, h('h4', { text: 'Some days on' }), h('div', { class: 'tl-sentence' }, from, 'and', add, 'days is', out2), h('p', { class: 'tl-note', text: 'Public holidays are not taken out of the working days.' }));
  live([a, b, from, add], run);
}

/** An IPv4 network from a CIDR: its addresses and how many hosts. Exported for the checks. */
export function cidrInfo (s) {
  const m = /^\s*(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?\s*$/.exec(s); if (!m) throw new Error('write it like 192.168.1.0/24');
  const oct = m.slice(1, 5).map(Number); if (oct.some(o => o > 255)) throw new Error('each part is 0 to 255');
  const bits = m[5] == null ? 32 : +m[5]; if (bits > 32) throw new Error('the part after / is 0 to 32');
  const ip = ((oct[0] << 24) | (oct[1] << 16) | (oct[2] << 8) | oct[3]) >>> 0, mask = bits ? (0xffffffff << (32 - bits)) >>> 0 : 0;
  const net = (ip & mask) >>> 0, bc = (net | ~mask) >>> 0, str = x => [24, 16, 8, 0].map(s => (x >>> s) & 255).join('.');
  const total = 2 ** (32 - bits), hosts = bits >= 31 ? total : total - 2;
  return { network: str(net), broadcast: str(bc), mask: str(mask), wildcard: str(~mask >>> 0), first: bits >= 31 ? str(net) : str(net + 1), last: bits >= 31 ? str(bc) : str(bc - 1), hosts, bits,
    kind: (oct[0] === 10 || (oct[0] === 172 && oct[1] >= 16 && oct[1] < 32) || (oct[0] === 192 && oct[1] === 168)) ? 'private' : oct[0] === 127 ? 'this computer (loopback)' : (oct[0] === 169 && oct[1] === 254) ? 'link-local' : oct[0] >= 224 && oct[0] < 240 ? 'multicast' : 'public' };
}
export function cidr (p, ctx) {
  const src = input('192.168.1.0/24'), out = h('div'), say = status();
  const run = () => { out.innerHTML = ''; try { const r = cidrInfo(src.value); say.say('A ' + r.kind + ' network.', 'ok'); out.append(facts([['Network', r.network + '/' + r.bits], ['Mask', r.mask], ['Wildcard', r.wildcard], ['First host', r.first], ['Last host', r.last], ['Broadcast', r.broadcast], ['Hosts', r.hosts.toLocaleString()]])); } catch (e) { say.say(e.message, 'bad'); } };
  p.append(field('Network', src), say, out); live([src], run);
}
