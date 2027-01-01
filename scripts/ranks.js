// Layout: open-addressed offsets, then [u8 length, u24 rank, token bytes].
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
export function ranks() {
  const vocab =
    require("../node_modules/gpt-tokenizer/cjs/bpeRanks/o200k_base.js").default;
  const slots = 1 << 19,
    index = Buffer.alloc(slots * 4);
  let offset = index.length;
  const records = vocab.map((token, rank) => {
    const bytes = Buffer.from(token);
    let h = 0;
    for (const b of bytes) h = (Math.imul(31, h) + b) | 0;
    let bucket = (h ^ (h >>> 16)) & (slots - 1);
    while (index.readUInt32LE(bucket * 4)) bucket = (bucket + 1) & (slots - 1);
    index.writeUInt32LE(offset, bucket * 4);
    const record = Buffer.alloc(4 + bytes.length);
    record.writeUInt8(bytes.length, 0);
    record.writeUIntLE(rank, 1, 3);
    bytes.copy(record, 4);
    offset += record.length;
    return record;
  });
  return Buffer.concat([index, ...records]);
}
