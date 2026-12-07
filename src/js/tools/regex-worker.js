/**
 * The regular expression tester's matching (v3.67.0), in a worker of its
 * own, so a pattern that would run for ever (catastrophic backtracking) is
 * stopped by the page after a second instead of freezing it.
 */
self.onmessage = e => {
  const { pattern, flags, text, replace } = e.data;
  try {
    const re = new RegExp(pattern, flags.includes('g') ? flags : flags + 'g');
    const matches = [];
    for (const m of text.matchAll(re)) {
      matches.push({ at: m.index, text: m[0], groups: m.slice(1), named: m.groups || null });
      if (matches.length >= 5000) break;
      if (!m[0].length && re.lastIndex === m.index) re.lastIndex++;
    }
    const replaced = replace != null ? text.replace(new RegExp(pattern, flags), replace) : null;
    self.postMessage({ ok: true, matches, replaced });
  } catch (err) { self.postMessage({ ok: false, error: err.message }); }
};
