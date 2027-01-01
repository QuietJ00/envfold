import { lstat, open } from "node:fs/promises";
import { basename, resolve, sep } from "node:path";
import { frame, inspect, observe, inventory } from "./index.js";

async function choose(path) {
  const handle = await open(path, "r");
  const bytes = Buffer.alloc(16);
  try {
    await handle.read(bytes);
  } finally {
    await handle.close();
  }
  const prefix = bytes.toString("hex");
  if (prefix.startsWith("53514c69746520666f726d6174203300")) return "sqlite";
  if (process.platform === "darwin") {
    if (prefix.startsWith("255044462d")) return "pdf";
    if (/^(89504e47|ffd8ff|47494638|49492a00|4d4d002a)/.test(prefix))
      return "ocr";
  }
}

const privateName =
  /(^\.|id_rsa|id_ed25519|credential|password|passwd|secret|private[_-]?key|token|cookie|^auth\.|\.env$|\.(pem|pfx|key|p12|keystore|kdbx)$)/i;
async function readOne(file, options) {
  if (privateName.test(basename(file)))
    throw Error("Sensitive filename excluded");
  const reader = await choose(file);
  if (!reader) return observe(file, options);
  try {
    return await observe(file, { ...options, adapter: reader });
  } catch {
    return inspect(
      frame([
        {
          id: "status",
          role: "warning",
          label: reader + " unavailable. Metadata only.",
          state: { bytes: (await lstat(file)).size },
        },
      ]),
      options,
    );
  }
}

// A cache belongs to one observer. Never reuse it across different MCP clients.
export function createObserver() {
  let cache = new Map();
  return async function auto(target = ".", options = {}) {
    const { budget = 2048, goal = "" } = options;
    if (target === "@frontmost")
      return observe(target, { budget, goal, adapter: "desktop" });
    if (options.adapter || target === "-" || /^https?:\/\//i.test(target))
      return observe(target, options);
    const root = resolve(target);
    const stat = await lstat(root);
    if (stat.isFile()) return readOne(root, { goal, budget });
    if (!stat.isDirectory()) throw Error("Expected a file or directory");
    const entries = (await inventory(root)).filter(
      (e) =>
        !e.dir && !e.name.split(sep).some((part) => privateName.test(part)),
    );
    const keywords = goal.toLowerCase().split(/\s+/).filter(Boolean);
    const score = (file) =>
      keywords.filter((w) => file.name.toLowerCase().includes(w)).length;
    entries.sort(
      (a, b) =>
        score(b) - score(a) ||
        b.modified - a.modified ||
        a.name.localeCompare(b.name),
    );
    const chosen = entries.slice(0, 32);
    const nodes = [],
      nextCache = new Map();
    let incomplete = entries.length - chosen.length,
      unavailable = 0;
    for (const entry of chosen) {
      const file = resolve(root, entry.name);
      const key = JSON.stringify([
        file,
        entry.bytes,
        entry.modified,
        entry.ctime,
        goal,
        budget,
      ]);
      let snap = cache.get(key);
      try {
        if (!snap)
          snap = await readOne(file, { goal, budget: Math.min(budget, 512) });
        nextCache.set(key, snap);
        const partial =
          snap.stats.omitted ||
          snap.stats.clipped ||
          snap.elements.some(
            (e) =>
              e.role === "binary" ||
              e.label.includes("unavailable. Metadata only."),
          );
        if (partial) incomplete++;
        const label = entry.name;
        nodes.push({
          id: entry.name + "/",
          role: "file",
          label,
          state: snap.type + (partial ? " partial" : ""),
        });
        if (snap.elements.length > 64) {
          if (!partial) incomplete++;
          nodes[nodes.length - 1].state = snap.type + " partial";
        }
        for (const e of snap.elements.slice(0, 64)) {
          nodes.push({
            id: entry.name + "/" + e.id,
            role: e.role,
            label: label + " › " + e.label,
            state: e.state,
            actions: e.actions,
          });
        }
      } catch {
        unavailable++;
        nodes.push({
          id: entry.name + "/",
          role: "warning",
          label: entry.name,
          state: "unavailable",
        });
      }
    }
    cache = nextCache;
    const snapshot = inspect(
      frame(
        nodes,
        "Workspace · " + chosen.length + "/" + entries.length + " files",
      ),
      { goal, budget },
    );
    snapshot.stats.discovery = {
      files: entries.length,
      selected: chosen.length,
      incomplete,
      unavailable,
    };
    return snapshot;
  };
}
