// The standalone hook runs in a new process. Probe a prebuilt o200k_base
// vocabulary instead of allocating a Map of 200k strings on every invocation.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { O200K_TOKEN_SPLIT_REGEX as pieces } from "../node_modules/gpt-tokenizer/cjs/encodingParams/constants.js";
let table;
const slots = 1 << 19;
function lookup(bytes, start, end) {
  let h = 0;
  for (let i = start; i < end; i++) h = (Math.imul(31, h) + bytes[i]) | 0;
  let bucket = (h ^ (h >>> 16)) & (slots - 1);
  for (let probe = 0; probe < slots; probe++) {
    const p = table.readUInt32LE(bucket * 4);
    if (!p) return Infinity;
    if (
      table[p] === end - start &&
      table.compare(bytes, start, end, p + 4, p + 4 + end - start) === 0
    )
      return table.readUIntLE(p + 1, 3);
    bucket = (bucket + 1) & (slots - 1);
  }
  throw Error("Invalid token index");
}
function length(piece) {
  const bytes = Buffer.from(piece);
  const n = bytes.length;
  if (n === 1 || lookup(bytes, 0, n) !== Infinity) return 1;
  // Avoid quadratic work on pathological unbroken strings. Caller passes through.
  if (n > 512) throw Error("Unusually long token piece");
  const cuts = Array.from({ length: n + 1 }, (_, i) => i);
  const rank = (i) => lookup(bytes, cuts[i], cuts[i + 2]);
  const ranks = Array.from({ length: n - 1 }, (_, i) => rank(i));
  while (ranks.length) {
    let pos = -1,
      best = Infinity;
    for (let i = 0; i < ranks.length; i++)
      if (ranks[i] < best) {
        pos = i;
        best = ranks[i];
      }
    if (pos === -1) break;
    cuts.splice(pos + 1, 1);
    ranks.splice(pos, 1);
    if (pos > 0) ranks[pos - 1] = rank(pos - 1);
    if (pos < ranks.length) ranks[pos] = rank(pos);
  }
  return cuts.length - 1;
}
export function tokens(text) {
  table ??= readFileSync(join(__dirname, "ranks.bin"));
  let total = 0;
  const counts = new Map();
  for (const match of text.matchAll(pieces)) {
    const piece = match[0];
    let size = counts.get(piece);
    if (!size) {
      size = length(piece);
      counts.set(piece, size);
    }
    total += size;
  }
  return total;
}
