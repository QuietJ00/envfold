import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import hook from "../runtime/engine.cjs";
import { tokens } from "../src/core.js";
import { shorten } from "../src/hook-engine.js";
import { parse } from "parse5";

const page = readFileSync("examples/checkout.html", "utf8");
const css = Array.from(
  { length: 72 },
  (_, n) => ".row-" + n + " { padding: " + n + "px; margin: 2px; }",
);
const html = page.replace(
  "<head>",
  "<head><style>\n" + css.join("\n") + "\n</style>",
);
function tags(text) {
  const list = [];
  function visit(node) {
    if (node.tagName)
      list.push([node.tagName, node.attrs.map((a) => [a.name, a.value])]);
    for (const child of node.childNodes ?? []) visit(child);
  }
  visit(parse(text));
  return list;
}
const body = (s) => s.slice(s.indexOf("\n") + 1);
test("the fast standalone counter matches o200k including Unicode and token boundaries", () => {
  const cases = [
    page,
    html,
    "🦕 + 🐵",
    "한글 테스트 🙂 فارسی café 0123456",
    "a'.b\r\n\t   ",
    "\u0000\u0001",
    'data-id="abc"',
    "<|endoftext|>",
    JSON.stringify(css),
    " hello 🚀".repeat(50),
  ];
  let seed = 371;
  for (let i = 0; i < 160; i++) {
    let s = "";
    for (let j = 0; j < 70; j++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      s += String.fromCodePoint(seed % (i % 2 === 0 ? 128 : 0xd7ff));
    }
    cases.push(s);
  }
  for (const text of cases)
    assert.equal(hook.tokens(text), tokens(text), text.slice(0, 60));
});
test("form attributes, script contents, inline labels and CSS exceptions survive compaction", () => {
  const raw = html
    .replace(
      "</body>",
      `<span>A</span>\n<span>B</span><pre>  a  \n b </pre><textarea>   X  Y </textarea><input data-x='a > b' value="keep  spaces"><script>const a = "a  b";</script></body>`,
    )
    .replace(".row-32 { padding: 32px;", ".row-32 { padding: 89px;");
  const small = hook.shorten(raw);
  assert.deepEqual(small, shorten(raw));
  assert(small.after < small.before * 0.5);
  assert.deepEqual(tags(body(small.text)), tags(raw));
  for (const s of [
    "<span>A</span>\n<span>B</span>",
    'const a = "a  b";',
    "<pre>  a  \n b </pre>",
    "<textarea>   X  Y </textarea>",
    ".row-32 { padding: 89px;",
  ])
    assert(small.text.includes(s));
  const expanded = small.text.replace(
    /\/\* for each i=(\d+)\.\.(\d+) inclusive, substitute \{i\}: ([^\n]*?) \*\//g,
    (_, a, b, row) =>
      Array.from({ length: b - a + 1 }, (_, j) =>
        row.replaceAll("{i}", String(+a + j)),
      ).join("\n"),
  );
  assert.equal(
    expanded.match(/<style>([^]*?)<\/style>/)[1],
    raw.match(/<style>([^]*?)<\/style>/)[1],
  );
});
test("record tables can be expanded exactly, including nulls and string values", () => {
  const records = Array.from({ length: 26 }, (_, i) => ({
    sku: "X" + i,
    available: i % 2 === 0,
    units: i * 7,
    description: i % 2 ? null : 'a, "b"',
  }));
  const small = hook.shorten(JSON.stringify(records, null, 6));
  const { columns, rows } = JSON.parse(body(small.text));
  assert.deepEqual(
    rows.map((row) =>
      Object.fromEntries(columns.map((key, i) => [key, row[i]])),
    ),
    records,
  );
});
test("duplicate properties, negative zero, exponent and large numbers are never normalized", () => {
  const raw =
    "[\n" +
    Array(20)
      .fill(
        '  {\n          "id": 9007199254740993,\n          "id": -0,\n          "ratio": 3.00e+2\n  }',
      )
      .join(",\n") +
    "\n]";
  const small = body(hook.shorten(raw).text);
  assert.equal(small.replaceAll("\n", ""), raw.replace(/\s/g, ""));
});
test("never compact upstream truncation notices, repeated markers or malformed HTML", () => {
  const s = "syncing resource batch\n".repeat(400);
  for (const raw of [
    "Warning: truncated output (original token count: 5962)\n" + s,
    s + "…300 tokens truncated…",
    html.replace("</html>", "cut"),
    html.replace('id="pay"', "id=x id=y"),
    "[Envfold]\n" + s,
  ])
    assert.equal(hook.shorten(raw), undefined);
});
