// For any host that accepts a plain stdin -> stdout tool-result transform.
import { shorten } from "./hook-engine.js";
import { MAX_BYTES } from "./core.js";
import { once } from "node:events";
export async function filter(input, output) {
  async function send(bytes) {
    if (!output.write(bytes)) await once(output, "drain");
  }
  const chunks = [];
  let bytes = 0,
    raw = process.env.ENVFOLD_OFF === "1" || process.env.ENVFOLD_RAW === "1";
  for await (const chunk of input) {
    bytes += chunk.length;
    if (!raw && bytes > MAX_BYTES) {
      raw = true;
      for (const item of chunks) await send(item);
      chunks.length = 0;
    }
    if (raw) await send(chunk);
    else chunks.push(chunk);
  }
  if (raw) return;
  const buffer = Buffer.concat(chunks);
  let candidate;
  try {
    const value = new TextDecoder("utf8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(buffer);
    if (
      value.length >= 512 &&
      !value.includes("\0") &&
      !value.startsWith("[Envfold")
    )
      candidate = shorten(value)?.text;
  } catch {}
  await send(candidate ?? buffer);
}
