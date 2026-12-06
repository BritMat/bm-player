/**
 * OPRA's database read in the page (v3.66.0), for headphone correction on
 * the phone, where the desktop reads it in its main process (main/opra.js,
 * the same sums: the phone's tests check the two agree). OPRA is an open
 * database of headphones and EQ curves for them (github.com/opra-project/
 * OPRA, its data CC BY-SA 4.0), one JSONL file of about 13 MB.
 *
 *   parse(text)      vendors, products with curves, and the curves
 *   search(db, q)    up to 40 headphones matching every word, each with its
 *                    curves (who made each, and from what)
 *   curve(db, id)    one curve for sound-chain.js: { id, name, author,
 *                    details, link, gain, bands, skipped }
 */
const KINDS = { peak_dip: 'peak', low_shelf: 'lowshelf', high_shelf: 'highshelf' };
export const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

export function parse (text) {
  const vendors = new Map(), products = new Map(), eqs = new Map();
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    let o; try { o = JSON.parse(line); } catch (_) { continue; }
    if (o.type === 'vendor') vendors.set(o.id, o.data?.name || o.id);
    else if (o.type === 'product') products.set(o.id, { id: o.id, name: o.data?.name || o.id, vendor: o.data?.vendor_id, kind: o.data?.subtype || o.data?.type || '', eqs: [] });
    else if (o.type === 'eq' && o.data?.type === 'parametric_eq') eqs.set(o.id, { id: o.id, product: o.data.product_id, author: o.data.author || '', details: o.data.details || '', link: o.data.link || '', p: o.data.parameters || {} });
  }
  for (const e of eqs.values()) products.get(e.product)?.eqs.push(e.id);
  const list = [];
  for (const p of products.values()) {
    if (!p.eqs.length) continue;
    p.vendorName = vendors.get(p.vendor) || p.vendor || '';
    p.key = norm(p.vendorName + ' ' + p.name);
    list.push(p);
  }
  return { list, eqs, products };
}

export function search (d, query) {
  const words = norm(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  const hits = d.list.filter(p => words.every(w => p.key.includes(w)));
  const q = norm(query);
  hits.sort((a, b) => (b.key.startsWith(q) - a.key.startsWith(q)) || a.key.length - b.key.length || a.key.localeCompare(b.key));
  return hits.slice(0, 40).map(p => ({
    id: p.id, name: p.name, vendor: p.vendorName, kind: p.kind,
    eqs: p.eqs.map(id => { const e = d.eqs.get(id); return { id, author: e.author, details: e.details }; }),
  }));
}

export function curve (d, id) {
  const e = d.eqs.get(id); if (!e) return null;
  const p = d.products.get(e.product) || {};
  const bands = [], kinds = e.p.bands || [];
  let skipped = 0;
  for (const b of kinds) {
    const t = KINDS[b.type];
    if (!t || !(b.frequency > 0)) { skipped++; continue; }
    bands.push([t, +b.frequency, +b.gain_db || 0, +b.q || 0.707]);
  }
  return { id, name: ((p.vendorName || '') + ' ' + (p.name || '')).trim(), author: e.author, details: e.details, link: e.link, gain: +e.p.gain_db || 0, bands: bands.slice(0, 20), skipped: skipped + Math.max(0, bands.length - 20) };
}
