// Only called for likely candidates. Do not load provider code in a tool hook.
import { fold, tokens } from "./core.js";

function minify(text) {
  // Preserve large integer literals, duplicate keys and escape sequences.
  JSON.parse(text);
  return text.replace(/"(?:[^"\\]|\\.)*"|[ \r\n\t]+/g, (s) =>
    s.startsWith('"') ? s : "",
  );
}

function repeats(text) {
  const lines = text.split("\n"),
    out = [];
  for (let i = 0; i < lines.length;) {
    let j = i + 1;
    while (j < lines.length && lines[j] === lines[i]) j++;
    if (j - i >= 4) out.push(lines[i] + "  [×" + (j - i) + " identical lines]");
    else out.push(...lines.slice(i, j));
    i = j;
  }
  return out.join("\n");
}

export function shorten(text) {
  const s = text.trimStart();
  let result;
  if (s.startsWith("{") || s.startsWith("[")) {
    try {
      result = minify(text);
    } catch {}
  }
  if (/^<(?:!doctype\s+html|html\b|body\b)/i.test(s)) {
    if (!/<\/(?:body|html)>\s*$/i.test(s)) return;
    const snap = fold(text, { type: "html", budget: 1800 });
    if (snap.stats.omitted || snap.stats.clipped || !snap.elements.length)
      return;
    result = "Visible HTML summary (markup omitted)\n" + snap.compact;
  }
  result ??= repeats(text);
  if (!result || result === text) return;
  const before = tokens(text);
  if (before < 256) return;
  const marked = "[Envfold · compact tool output]\n" + result;
  const after = tokens(marked);
  if (after + 64 >= before || after > before * 0.8 || after > 1950) return;
  return { text: marked, before, after };
}
