/**
 * The Tools tab's PDF tools (v3.67.0): pdf-lib writes, pdf.js reads and
 * draws, the same two libraries as the PDF tab, loaded the first time.
 */
import { h, field, row, input, select, buttons, drop, status, fmtBytes, save, saveMany, baseName, imageOf, canvasBlob, textOut } from './ui.js';
import { loadScript } from '../lazy.js';

const pdflib = () => window.PDFLib ? Promise.resolve(window.PDFLib) : loadScript('vendor/pdf-lib.min.js').then(() => window.PDFLib);
const pdfjs = () => window.pdfjsLib ? Promise.resolve(window.pdfjsLib) : loadScript('vendor/pdf.min.js').then(() => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js'; return window.pdfjsLib; });
const PDF = 'application/pdf,.pdf';

/** "1-3, 5, 8-" as groups of page numbers (from 1), within n pages. Exported for the checks. */
export function ranges (s, n) {
  const out = [];
  for (const part of String(s || '').split(',')) {
    const m = /^\s*(\d*)\s*(?:(-)\s*(\d*))?\s*$/.exec(part);
    if (!m || (!m[1] && !m[3])) continue;
    const a = m[1] ? +m[1] : 1, b = m[2] ? (m[3] ? +m[3] : n) : a;
    const g = []; for (let i = Math.max(1, a); i <= Math.min(n, b); i++) g.push(i);
    if (g.length) out.push(g);
  }
  return out;
}

async function load (f, L) {
  try { return await L.PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: true }); }
  catch (e) { throw new Error(f.name + ' could not be read as a PDF (' + e.message + ')'); }
}

export function pdfMerge (p, ctx) {
  const list = h('ol', { class: 'tl-list' }), say = status(); let files = [];
  const draw = () => {
    list.innerHTML = '';
    files.forEach((f, i) => list.append(h('li', {}, h('span', { text: f.name + ' · ' + fmtBytes(f.size) }),
      h('button', { type: 'button', class: 'gm-x', title: 'Earlier', 'aria-label': 'Earlier', disabled: i === 0, onclick: () => { [files[i - 1], files[i]] = [files[i], files[i - 1]]; draw(); }, text: '↑' }),
      h('button', { type: 'button', class: 'gm-x', title: 'Later', 'aria-label': 'Later', disabled: i === files.length - 1, onclick: () => { [files[i + 1], files[i]] = [files[i], files[i + 1]]; draw(); }, text: '↓' }),
      h('button', { type: 'button', class: 'gm-x', title: 'Take it off', 'aria-label': 'Take it off', onclick: () => { files.splice(i, 1); draw(); }, text: '×' }))));
  };
  p.append(drop({ accept: PDF, multiple: true, label: 'Drop PDFs here, in any order', onFiles: fs => { files = files.concat(fs); draw(); } }), list, say,
    buttons(['Merge and save', async () => {
      if (files.length < 2) { say.say('Two PDFs or more are needed.', 'bad'); return; }
      try {
        const L = await pdflib(), out = await L.PDFDocument.create();
        for (const f of files) { const d = await load(f, L); for (const pg of await out.copyPages(d, d.getPageIndices())) out.addPage(pg); }
        const bytes = await out.save();
        say.say(out.getPageCount() + ' pages, ' + fmtBytes(bytes.length) + '.', 'ok');
        await save(baseName(files[0].name) + ' merged.pdf', bytes, ctx);
      } catch (e) { say.say(e.message, 'bad'); }
    }, { primary: true }]));
}

export function pdfSplit (p, ctx) {
  const how = select([['each', 'Every page on its own'], ['ranges', 'The pages I list']], 'each'), list = input('', { placeholder: '1-3, 4, 7-' }), say = status();
  const listF = field('Pages', list, 'Each part, split by commas, becomes a file: 1-3, 4, 7- makes three'); let file = null, n = 0;
  how.onchange = () => { listF.hidden = how.value !== 'ranges'; }; how.onchange();
  p.append(drop({ accept: PDF, label: 'Drop a PDF here', onFiles: async ([f]) => { try { const L = await pdflib(); n = (await load(f, L)).getPageCount(); file = f; say.say(n + ' pages.'); } catch (e) { say.say(e.message, 'bad'); } } }),
    field('How', how), listF, say, buttons(['Split and save', async () => {
      if (!file) return;
      try {
        const L = await pdflib(), src = await load(file, L);
        const groups = how.value === 'each' ? Array.from({ length: n }, (_, i) => [i + 1]) : ranges(list.value, n);
        if (!groups.length) { say.say('No pages in that list.', 'bad'); return; }
        const files = [];
        for (const g of groups) { const d = await L.PDFDocument.create(); for (const pg of await d.copyPages(src, g.map(x => x - 1))) d.addPage(pg); files.push({ name: baseName(file.name) + ' ' + (g.length > 1 ? g[0] + '-' + g[g.length - 1] : g[0]) + '.pdf', data: await d.save() }); }
        files.length === 1 ? await save(files[0].name, files[0].data, ctx) : await saveMany(files, ctx);
        say.say(files.length + ' files.', 'ok');
      } catch (e) { say.say(e.message, 'bad'); }
    }, { primary: true }]));
}

export function pdfCompress (p, ctx) {
  const say = status(); let file = null;
  p.append(drop({ accept: PDF, label: 'Drop a PDF here', onFiles: ([f]) => { file = f; say.say(fmtBytes(f.size) + ' now.'); } }), say, buttons(['Make it lighter and save', async () => {
    if (!file) return;
    try {
      const L = await pdflib(), d = await load(file, L);
      d.setTitle(''); d.setAuthor(''); d.setSubject(''); d.setKeywords([]); d.setProducer(''); d.setCreator('');
      const bytes = await d.save({ useObjectStreams: true, addDefaultPage: false });
      const k = Math.round((1 - bytes.length / file.size) * 100);
      say.say(fmtBytes(file.size) + ' to ' + fmtBytes(bytes.length) + (k > 0 ? ' (' + k + '% lighter).' : '. It was as light as this way can make it.'), k > 0 ? 'ok' : '');
      if (bytes.length < file.size) await save(baseName(file.name) + ' lighter.pdf', bytes, ctx);
    } catch (e) { say.say(e.message, 'bad'); }
  }, { primary: true }]), h('p', { class: 'tl-note', text: 'This packs the PDF\'s insides and takes out its details (title, author, the program that made it). Pictures in it stay as they are, so a PDF of scans gets only a little lighter.' }));
}

export function pdfRotate (p, ctx) {
  const which = input('', { placeholder: 'all' }), turn = select([['90', 'A quarter turn right'], ['180', 'Upside down'], ['270', 'A quarter turn left']], '90'), say = status(); let file = null, n = 0;
  p.append(drop({ accept: PDF, label: 'Drop a PDF here', onFiles: async ([f]) => { try { const L = await pdflib(); n = (await load(f, L)).getPageCount(); file = f; say.say(n + ' pages.'); } catch (e) { say.say(e.message, 'bad'); } } }),
    row(field('Pages', which, 'Empty for all, or 1-3, 5'), field('Turn', turn)), say, buttons(['Turn and save', async () => {
      if (!file) return;
      try {
        const L = await pdflib(), d = await load(file, L), pages = d.getPages();
        const set = which.value.trim() ? ranges(which.value, n).flat() : pages.map((_, i) => i + 1);
        for (const i of set) { const pg = pages[i - 1]; pg.setRotation(L.degrees((pg.getRotation().angle + +turn.value) % 360)); }
        await save(baseName(file.name) + ' turned.pdf', await d.save(), ctx);
        say.say(set.length + ' pages turned.', 'ok');
      } catch (e) { say.say(e.message, 'bad'); }
    }, { primary: true }]));
}

export function pdfText (p, ctx) {
  let name = 'text';
  const say = status(), out = textOut({ rows: 16, placeholder: 'The words appear here', name: () => name + '.txt' }, ctx);
  p.append(drop({ accept: PDF, label: 'Drop a PDF here', onFiles: async ([f]) => {
    name = baseName(f.name); say.say('Reading it…');
    try {
      const lib = await pdfjs(), doc = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise, parts = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const tc = await (await doc.getPage(i)).getTextContent();
        let line = '', lastY = null; const lines = [];
        for (const it of tc.items) { const y = it.transform?.[5]; if (lastY != null && Math.abs(y - lastY) > 2) { lines.push(line); line = ''; } line += it.str; lastY = y; if (it.hasEOL) { lines.push(line); line = ''; lastY = null; } }
        if (line) lines.push(line);
        parts.push(lines.join('\n').replace(/\n{3,}/g, '\n\n').trim());
      }
      const text = parts.join('\n\n\f\n\n');
      out.area.value = text;
      say.say(doc.numPages + ' pages, ' + text.split(/\s+/).filter(Boolean).length + ' words.' + (text.trim() ? '' : ' No words found: it may be scans, which have pictures of words.'), text.trim() ? 'ok' : 'bad');
    } catch (e) { say.say('It could not be read: ' + e.message, 'bad'); }
  } }), say, out);
}

export function pdfImages (p, ctx) {
  const size = select([['fit', 'Each page the size of its picture'], ['a4', 'A4 pages'], ['letter', 'US Letter pages']], 'fit'), list = h('ol', { class: 'tl-list' }), say = status(); let files = [];
  p.append(drop({ accept: 'image/jpeg,image/png,image/webp', multiple: true, label: 'Drop pictures here, in page order', onFiles: fs => { files = files.concat(fs); list.innerHTML = ''; for (const f of files) list.append(h('li', { text: f.name })); } }), list, field('Pages', size), say,
    buttons(['Make the PDF and save', async () => {
      if (!files.length) return;
      try {
        const L = await pdflib(), d = await L.PDFDocument.create();
        const PAGE = { a4: [595.28, 841.89], letter: [612, 792] };
        for (const f of files) {
          let bytes = new Uint8Array(await f.arrayBuffer()), img;
          if (/png/.test(f.type)) img = await d.embedPng(bytes);
          else if (/jpe?g/.test(f.type)) img = await d.embedJpg(bytes);
          else { const im = await imageOf(f), c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0); img = await d.embedJpg(new Uint8Array(await (await canvasBlob(c, 'image/jpeg', 0.92)).arrayBuffer())); }
          const [pw, ph] = PAGE[size.value] ? (img.width > img.height ? [PAGE[size.value][1], PAGE[size.value][0]] : PAGE[size.value]) : [img.width, img.height];
          const k = Math.min(pw / img.width, ph / img.height), page = d.addPage([pw, ph]);
          page.drawImage(img, { x: (pw - img.width * k) / 2, y: (ph - img.height * k) / 2, width: img.width * k, height: img.height * k });
        }
        const bytes = await d.save(); say.say(files.length + ' pages, ' + fmtBytes(bytes.length) + '.', 'ok');
        await save(baseName(files[0].name) + '.pdf', bytes, ctx);
      } catch (e) { say.say(e.message, 'bad'); }
    }, { primary: true }], ['Start again', () => { files = []; list.innerHTML = ''; }]));
}

export function pdfPages (p, ctx) {
  const fmt = select([['png', 'PNG'], ['jpg', 'JPG']], 'png'), dpi = select([['72', 'Screen (72 dpi)'], ['150', 'Good (150 dpi)'], ['300', 'Print (300 dpi)']], '150'), which = input('', { placeholder: 'all' }), say = status(); let file = null;
  p.append(drop({ accept: PDF, label: 'Drop a PDF here', onFiles: ([f]) => { file = f; say.say(''); } }), row(field('Format', fmt), field('Sharpness', dpi)), field('Pages', which, 'Empty for all, or 1-3, 5'), say,
    buttons(['Make the pictures and save', async () => {
      if (!file) return;
      try {
        const lib = await pdfjs(), doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
        const set = which.value.trim() ? ranges(which.value, doc.numPages).flat() : Array.from({ length: doc.numPages }, (_, i) => i + 1);
        const files = [];
        for (const [k, i] of set.entries()) {
          say.say(`Page ${k + 1} of ${set.length}…`);
          const pg = await doc.getPage(i), vp = pg.getViewport({ scale: +dpi.value / 72 }), c = document.createElement('canvas');
          c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
          const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
          await pg.render({ canvasContext: g, viewport: vp }).promise;
          files.push({ name: baseName(file.name) + ' page ' + i + '.' + fmt.value, data: new Uint8Array(await (await canvasBlob(c, fmt.value === 'jpg' ? 'image/jpeg' : 'image/png', 0.92)).arrayBuffer()) });
        }
        files.length === 1 ? await save(files[0].name, files[0].data, ctx) : await saveMany(files, ctx);
        say.say(files.length + ' pictures.', 'ok');
      } catch (e) { say.say(e.message, 'bad'); }
    }, { primary: true }]));
}
