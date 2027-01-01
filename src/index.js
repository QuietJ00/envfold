import { pathToFileURL } from "node:url";
import { readdir, open, lstat, readFile } from "node:fs/promises";
import { resolve, join, basename } from "node:path";
import { fold, inspect, decodeBytes, MAX_BYTES } from "./core.js";
export * from "./core.js";

const skip = (name) =>
  name.startsWith(".") ||
  ["node_modules", "vendor", "dist", "build", "coverage"].includes(name) ||
  /\.(?:pem|p12|key|pfx|env)$/i.test(name);
export async function inventory(root) {
  const entries = [];
  async function walk(prefix, depth) {
    const files = await readdir(join(root, prefix), { withFileTypes: true });
    for (const d of files.sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      if (
        skip(d.name) ||
        d.isSymbolicLink() ||
        (!d.isFile() && !d.isDirectory())
      )
        continue;
      const name = join(prefix, d.name);
      if (entries.length >= 5000)
        throw Error("Over 5000 entries. Choose a smaller directory.");
      if (d.isDirectory()) {
        entries.push({ name, dir: true });
        if (depth < 3) await walk(name, depth + 1);
      } else {
        const stat = await lstat(join(root, name));
        if (stat.isFile())
          entries.push({
            name,
            bytes: stat.size,
            modified: stat.mtimeMs,
            ctime: stat.ctimeMs,
          });
      }
    }
  }
  await walk("", 0);
  return entries;
}
export async function readLocal(path) {
  const file = resolve(path);
  const stat = await lstat(file);
  if (stat.isDirectory())
    return {
      raw: JSON.stringify(
        (await inventory(file)).map(({ modified, ctime, ...item }) => item),
        null,
        2,
      ),
      type: "directory",
    };
  if (!stat.isFile())
    throw Error("Choose a regular file up to 1 MiB or a directory");
  if (/^\.env(?:\.|$)|\.(?:pem|p12|key|pfx)$/i.test(basename(file)))
    throw Error("Credential files are excluded");
  if (stat.size > MAX_BYTES) {
    const handle = await open(file, "r");
    try {
      const header = new Uint8Array(32);
      await handle.read(header);
      return { raw: decodeBytes(header, stat.size) };
    } finally {
      await handle.close();
    }
  }
  return { raw: decodeBytes(await readFile(file)) };
}
async function pageSource(url, render) {
  if (!render) {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error("HTTP " + response.status);
    return readStream(response.body);
  }
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({
    channel: process.env.ENVFOLD_BROWSER || "chrome",
    chromiumSandbox: true,
  });
  try {
    const page = await browser.newPage({ acceptDownloads: false });
    const response = await page.goto(url, {
      waitUntil: "load",
      timeout: 20000,
    });
    if (!response?.ok()) throw Error("Page load failed: " + response?.status());
    return await page.evaluate(() => {
      const root = document.body.cloneNode(true);
      root
        .querySelectorAll("script,style,noscript,template,svg,link,iframe")
        .forEach((x) => x.remove());
      for (const node of root.querySelectorAll("*")) {
        for (const attr of [...node.attributes]) {
          if (
            !/^(id|name|type|role|aria-[\w-]+|for|placeholder|title|alt|href|hidden|required|checked|selected|readonly|inert|disabled|contenteditable)$/.test(
              attr.name,
            )
          )
            node.removeAttribute(attr.name);
        }
      }
      return root.outerHTML;
    });
  } finally {
    await browser.close();
  }
}
export async function readStream(stream) {
  const chunks = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > MAX_BYTES) throw Error("Input exceeds 1 MiB");
    chunks.push(chunk);
  }
  return decodeBytes(Buffer.concat(chunks));
}
export async function observe(source, options = {}) {
  if (options.adapter) {
    if (["ocr", "desktop", "pdf", "sqlite"].includes(options.adapter)) {
      const { native } = await import("./native.js");
      return inspect(await native(options.adapter, source), options);
    }
    const plugin = await import(pathToFileURL(resolve(options.adapter)).href);
    return inspect(await plugin.default(source), options);
  }
  let input;
  if (source === "-") input = { raw: await readStream(process.stdin) };
  else if (/^https?:\/\//i.test(source))
    input = { raw: await pageSource(source, options.render) };
  else input = await readLocal(source);
  return fold(input.raw, { ...options, type: input.type ?? options.type });
}

export { createObserver } from "./auto.js";
