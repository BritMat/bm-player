/**
 * m-tools: the Tools tab on the phone (v3.69.0).
 *
 * The desktop's own (dash/tools.js and tools/*.js), with the tools that
 * work in the page alone: pictures, PDFs, files, text and code, colour, QR
 * codes and passwords, and the calculators. The ones that need the desktop
 * app's mpv or its screen are left out. Nothing leaves the phone.
 *
 * What a tool makes is saved into Downloads, in a folder BM Player
 * (Downloads.java): sent to Android in pieces, so a large file never
 * crosses as one string. In a desktop browser (testing the page) it is an
 * ordinary download.
 *
 * Its styles (css/tools.css) and its code are loaded the first time the tab
 * opens, so they cost the start nothing.
 */
import { call, has } from './m-android.js';
import { toast } from './m-ui.js';

const PIECE = 768 * 1024;   // bytes in each piece sent to Android

const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
const mimeOf = name => {
  const e = (/\.([a-z0-9]+)$/i.exec(name) || [])[1]?.toLowerCase() || '';
  return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', pdf: 'application/pdf',
    zip: 'application/zip', txt: 'text/plain', csv: 'text/csv', json: 'application/json', yaml: 'text/yaml', yml: 'text/yaml', html: 'text/html', md: 'text/markdown',
    wav: 'audio/wav', srt: 'application/x-subrip', bin: 'application/octet-stream' }[e] || 'application/octet-stream';
};

/** Saves bytes into Downloads: { path, size } as the tools expect, or { error }. */
export async function saveToDownloads (name, bytes) {
  const id = call('saveBegin', String(name || 'file'), mimeOf(name));
  if (!id) return { error: 'Android could not start the file' };
  for (let i = 0; i < bytes.length || i === 0; i += PIECE) {
    if (!call('saveChunk', id, b64(bytes.subarray(i, i + PIECE)))) return { error: 'the file could not be written (is the phone full?)' };
    if (i + PIECE < bytes.length) await new Promise(r => setTimeout(r, 0));   // the page breathes between pieces
    if (!bytes.length) break;
  }
  let r = {}; try { r = JSON.parse(call('saveEnd', id) || '{}') || {}; } catch (_) {}
  if (!r.ok) return { error: r.error || 'the file could not be saved' };
  toast('Saved in ' + r.where + ': ' + r.name, 2600);
  return { path: r.where + '/' + r.name, size: r.size, said: true };
}

let dash = null, starting = null;
function styles () {
  if (document.querySelector('link[data-tools-css]')) return Promise.resolve();
  return new Promise(ok => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'css/tools.css'; l.dataset.toolsCss = ''; l.onload = l.onerror = () => ok(); document.head.append(l); });
}

/** The tab opened: built the first time. */
export async function openTools () {
  if (dash) return dash;
  if (starting) return starting;
  starting = (async () => {
    const [{ ToolsDash }] = await Promise.all([import('./dash/tools.js'), styles()]);
    const api = has('saveBegin') ? { tools: {
      save: (name, bytes) => saveToDownloads(name, bytes),
      saveAll: async files => { const paths = []; for (const f of files) { const data = f.data instanceof Blob ? new Uint8Array(await f.data.arrayBuffer()) : f.data instanceof Uint8Array ? f.data : new TextEncoder().encode(String(f.data)); const r = await saveToDownloads(f.name, data); if (r.error) return r; paths.push(r.path); } return { paths }; },
    } } : null;
    dash = new ToolsDash(api, { app: false, touch: true, osd: (t, ms) => toast(t, ms || 1600) });
    window.__bmTools = dash;   // for the checks
    return dash;
  })();
  try { return await starting; } finally { starting = null; }
}

/** Back: an open tool goes back to the list first. */
export function toolsBack () {
  if (dash?.current) { dash.back(); return true; }
  return false;
}
