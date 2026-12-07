'use strict';
/**
 * The sound's own files (v3.68.0), kept where mpv can read them: in the
 * app's data folder, outside app.asar, in a folder of its own (sound).
 *
 *   sound:room (path?)   a room correction's impulse response: the WAV
 *                        chosen (a dialog when no path is given), read and
 *                        checked (main/ir.js), written again as 32-bit
 *                        float, and the most it lifts any frequency. Answers
 *                        { ok, room: { name, path, channels, rate, seconds,
 *                        peak } } or { ok: false, error } in words.
 *   sound:hrir           the head for headphone surround
 *                        (src/vendor/kemar/kemar-7.1.wav), copied out of the
 *                        app the first time: its place
 */
const { app, dialog, BrowserWindow } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const ir = require('./ir');

const dir = () => path.join(app.getPath('userData'), 'sound');

async function room (file) {
  try {
    if (!file) {
      const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
      const r = await dialog.showOpenDialog(win, {
        title: 'Choose a room correction (an impulse response)',
        properties: ['openFile'],
        filters: [{ name: 'Impulse response (WAV)', extensions: ['wav'] }, { name: 'All files', extensions: ['*'] }],
      });
      if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true };
      file = r.filePaths[0];
    }
    file = String(file);
    const st = fs.statSync(file);
    if (!st.isFile()) return { ok: false, error: 'that is not a file' };
    if (st.size > 64 * 1024 * 1024) return { ok: false, error: 'it is too large for an impulse response' };
    const { rate, channels } = ir.readWav(fs.readFileSync(file));
    const bytes = ir.writeWavF32(channels, rate);
    const id = crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 12);
    fs.mkdirSync(dir(), { recursive: true });
    const out = path.join(dir(), 'room-' + id + '.wav');
    if (!fs.existsSync(out)) fs.writeFileSync(out, bytes);
    const peak = Math.max(...channels.map(c => ir.irPeakDb(c, rate)));
    return { ok: true, room: { name: path.basename(file).replace(/\.wav$/i, ''), path: out, channels: channels.length, rate, seconds: +(channels[0].length / rate).toFixed(3), peak: +peak.toFixed(2) } };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
}

function hrir () {
  const from = path.join(app.getAppPath(), 'src', 'vendor', 'kemar', 'kemar-7.1.wav');
  const to = path.join(dir(), 'kemar-7.1.wav');
  try {
    const src = fs.readFileSync(from);
    let same = false;
    try { same = fs.readFileSync(to).equals(src); } catch (_) {}
    if (!same) { fs.mkdirSync(dir(), { recursive: true }); fs.writeFileSync(to, src); }
    return { ok: true, path: to };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
}

function register (ipcMain) {
  ipcMain.handle('sound:room', (_, file) => room(typeof file === 'string' && file ? file : null));
  ipcMain.handle('sound:hrir', () => hrir());
}

module.exports = { register, room, hrir };
