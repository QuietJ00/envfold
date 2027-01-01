// A transport-independent contract. Emit one frame per observation.
export function frame(nodes, context = "") {
  return { schema: "envfold/source/1", context, nodes };
}
function describe(state) {
  if (state == null) return "";
  if (typeof state === "string") return state;
  return JSON.stringify(state, (k, v) =>
    /secret|password|token|authorization|api[_-]?key|cookie/i.test(k)
      ? "[redacted]"
      : v,
  );
}
export function fromSource(doc, add) {
  if (doc?.schema !== "envfold/source/1" || !Array.isArray(doc.nodes))
    throw Error("Expected envfold/source/1 with nodes[]");
  const ids = new Set();
  if (doc.context) add("context", "heading", doc.context);
  for (const n of doc.nodes) {
    if (
      !n ||
      typeof n.id !== "string" ||
      !n.id ||
      ids.has(n.id) ||
      typeof n.label !== "string" ||
      !Array.isArray(n.actions ?? []) ||
      n.actions?.some((a) => typeof a !== "string" || !a.trim())
    )
      throw Error(
        "Each node needs a unique string id, label and optional string[] actions",
      );
    ids.add(n.id);
    add(
      "node:" + n.id,
      n.role || "object",
      n.label,
      n.actions,
      describe(n.state),
    );
  }
}
export function binaryFrame(bytes, size = bytes.length) {
  const signature = Array.from(bytes.subarray(0, 12), (v) =>
    v.toString(16).padStart(2, "0"),
  ).join("");
  const formats = {
    "89504e47": "PNG",
    ffd8ff: "JPEG",
    25504446: "PDF",
    "504b0304": "ZIP container",
    47494638: "GIF",
    52494646: "RIFF",
    "1f8b": "gzip",
    "7f454c46": "ELF",
    "664c6143": "FLAC",
  };
  const format =
    Object.entries(formats).find(([prefix]) =>
      signature.startsWith(prefix),
    )?.[1] ?? (signature.slice(8, 16) === "66747970" ? "ISO media" : "unknown");
  return frame([
    {
      id: "file",
      role: "binary",
      label: format,
      state: { bytes: size, coverage: "metadata only" },
    },
  ]);
}
export function decodeBytes(bytes, size = bytes.length) {
  let raw;
  try {
    raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {}
  if (
    raw === undefined ||
    /[\x00-\x08\x0e-\x1a]/.test(raw) ||
    size > bytes.length
  )
    return JSON.stringify(binaryFrame(bytes, size));
  return raw;
}
