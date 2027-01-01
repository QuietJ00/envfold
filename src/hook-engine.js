// Only the automatic hook uses this representation. Never replace a page
// with a visible-text snapshot: code agents need markup and attributes.
import { parse } from "parse5";
import { tokens } from "./core.js";
export { tokens };

function minify(text) {
  // Preserve raw numeric literals, duplicate properties and escape sequences.
  const data = JSON.parse(text);
  let depth = 0;
  const rows = /^\s*\[\s*\{/.test(text);
  const compact = text.replace(
    /"(?:[^"\\]|\\.)*"|[ \r\n\t]+|[\[\]{},]/g,
    (s) => {
      if (s.startsWith('"')) return s;
      if (s === "[" || s === "{") depth++;
      if (s === "]" || s === "}") depth--;
      if (rows && s === "," && depth === 1) return ",\n";
      return s.trim();
    },
  );
  // Only pack records if expanding the table reproduces every original
  // literal and key in order. Duplicate keys, -0, escapes and unsafe
  // integers therefore keep the ordinary whitespace-only representation.
  if (
    rows &&
    data.length >= 6 &&
    JSON.stringify(data) === compact.split(",\n").join(",")
  ) {
    const keys = Object.keys(data[0]);
    if (
      keys.length >= 2 &&
      keys.length <= 64 &&
      data.every(
        (row) =>
          row !== null &&
          typeof row === "object" &&
          !Array.isArray(row) &&
          Object.keys(row).length === keys.length &&
          Object.keys(row).every(
            (key, i) =>
              key === keys[i] &&
              (row[key] === null || typeof row[key] !== "object"),
          ),
      )
    ) {
      const lines = data.map((row) =>
        JSON.stringify(keys.map((key) => row[key])),
      );
      const table =
        '{"columns":' +
        JSON.stringify(keys) +
        ',"rows":[\n' +
        lines.join(",\n") +
        "\n]}";
      if (table.length < compact.length * 0.85) return table;
    }
  }
  return compact;
}

// Factor only fully verified sequences in inline CSS. Every other rule,
// including exceptions inside a sequence, remains literal.
function css(text) {
  const lines = text.split("\n"),
    out = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const first = line.match(/\d+/)?.[0];
    const n = Number(first);
    let j = i + 1;
    if (
      first &&
      first === String(n) &&
      n < 1e9 &&
      line.length < 1024 &&
      !line.includes("{i}") &&
      /^[\w\s.#:%;,+(){}-]+$/.test(line) &&
      /\{.*\}/.test(line)
    ) {
      const template = line.replace(/\d+/g, (s) => (s === first ? "{i}" : s));
      while (
        j < lines.length &&
        lines[j] === template.replaceAll("{i}", String(n + j - i))
      )
        j++;
      if (j - i >= 5)
        out.push(
          "/* for each i=" +
            n +
            ".." +
            (n + j - i - 1) +
            " inclusive, substitute {i}: " +
            template +
            " */",
        );
      else for (let k = i; k < j; k++) out.push(lines[k]);
    } else out.push(line);
    i = j;
  }
  return out.join("\n");
}
function markup(source) {
  if (!/<\/(?:body|html)>\s*$/i.test(source)) return;
  let invalid = false;
  const root = parse(source, {
    sourceCodeLocationInfo: true,
    onParseError: (e) => {
      if (e.code !== "missing-doctype") invalid = true;
    },
  });
  if (invalid) return;
  const edits = [],
    todo = [root];
  const inline = new Set([
    "a",
    "abbr",
    "b",
    "bdi",
    "bdo",
    "cite",
    "code",
    "em",
    "i",
    "kbd",
    "mark",
    "q",
    "s",
    "small",
    "span",
    "strong",
    "sub",
    "sup",
    "time",
    "u",
    "var",
  ]);
  while (todo.length) {
    const node = todo.pop(),
      loc = node.sourceCodeLocation;
    if (
      node.tagName &&
      /^(pre|textarea|script|code|template|svg|math|xmp|plaintext)$/i.test(
        node.tagName,
      )
    )
      continue;
    if (node.childNodes)
      for (let k = 0; k < node.childNodes.length; k++) {
        const child = node.childNodes[k];
        if (
          child.nodeName === "#text" &&
          inline.has(node.childNodes[k - 1]?.tagName) &&
          inline.has(node.childNodes[k + 1]?.tagName)
        )
          continue;
        todo.push(child);
      }
    if (!loc) continue;
    if (node.nodeName === "#text") {
      const original = source.slice(loc.startOffset, loc.endOffset);
      if (node.parentNode.tagName === "style") {
        const next = css(original);
        if (next !== original)
          edits.push([loc.startOffset, loc.endOffset, next]);
      } else if (/^[ \t\r\n]*\n[ \t\r\n]*$/.test(original))
        edits.push([loc.startOffset, loc.endOffset, ""]);
    }
    if (!loc.startTag) continue;
    const { startOffset: a, endOffset: b } = loc.startTag;
    const raw = source.slice(a, b);
    // Transform only separators and simple attribute literals. Quoted
    // whitespace, embedded '>' and all attribute values stay intact.
    const next = raw
      .replace(/"[^"]*"|'[^']*'|[ \t\r\n]+/g, (v, i) => {
        if (/^[ \r\n\t]/.test(v)) return " ";
        return raw[i - 1] === "=" &&
          /^["'][\w.:-]+["']$/.test(v) &&
          raw[i + v.length] !== "/"
          ? v.slice(1, -1)
          : v;
      })
      .replace(/ \/>$/, ">");
    if (raw !== next) edits.push([a, b, next]);
  }
  let offset = 0;
  const parts = [];
  for (const [a, b, value] of edits.sort((x, y) => x[0] - y[0])) {
    if (a < offset) return;
    parts.push(source.slice(offset, a), value);
    offset = b;
  }
  return parts.join("") + source.slice(offset);
}
function repeats(text) {
  const lines = text.split("\n"),
    out = [];
  for (let i = 0; i < lines.length;) {
    let j = i + 1;
    while (j < lines.length && lines[j] === lines[i]) j++;
    if (j - i >= 4)
      out.push(
        lines[i].replace(/\r+$/, "") + "  [×" + (j - i) + " identical lines]",
      );
    else out.push(...lines.slice(i, j));
    i = j;
  }
  return out.join("\n");
}
export function shorten(text) {
  if (
    typeof text !== "string" ||
    text.length < 512 ||
    text.length > 1048576 ||
    text.includes("\0") ||
    text.includes("[Envfold]")
  )
    return;
  const s = text.trimStart();
  if (
    /^Warning: truncated output|…[0-9,]+ tokens truncated…|\[output truncated\]/i.test(
      s,
    )
  )
    return;
  let result;
  if (/^<(?:!doctype\s+html|html\b|body\b)/i.test(s)) result = markup(text);
  else if (s.startsWith("{") || s.startsWith("[")) {
    try {
      result = minify(text);
    } catch {
      return;
    }
  } else result = repeats(text);
  if (!result || result === text) return;
  const marked = "[Envfold]\n" + result;
  const before = tokens(text);
  if (before < 256) return;
  const after = tokens(marked);
  if (after + 64 >= before || after > before * 0.8 || after > 1950) return;
  return { text: marked, before, after };
}
