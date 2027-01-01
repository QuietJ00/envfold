import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
import { detect, extract, mask } from "./adapters.js";
export { detect };
export { frame, binaryFrame, decodeBytes } from "./source.js";
import { decodeBytes } from "./source.js";

export function inspect(value, options) {
  const raw =
    typeof value === "string"
      ? value
      : value instanceof Uint8Array
        ? decodeBytes(value)
        : JSON.stringify(value);
  return fold(raw, options);
}

export async function* track(iterable, options) {
  let previous;
  for await (const value of iterable) {
    const snapshot = inspect(value, options);
    yield { snapshot, delta: previous ? diff(previous, snapshot) : null };
    previous = snapshot;
  }
}
export const MAX_BYTES = 1024 * 1024;
const tokenizerOptions = { disallowedSpecial: new Set() };
export const tokens = (s) => countTokens(s, tokenizerOptions);
const clean = (s) =>
  mask(
    String(s)
      .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
function hash(text) {
  let n = 2166136261;
  for (let i = 0; i < text.length; i++)
    n = Math.imul(n ^ text.charCodeAt(i), 16777619);
  return (n >>> 0).toString(36).padStart(7, "0").slice(-6);
}
export function line(e) {
  if (e.role === "field" && !e.actions.length && !e.state) return e.label;
  if (e.role === "text" && !e.actions.length)
    return e.label + (e.state ? " [" + e.state + "]" : "");
  return (
    "@" +
    e.id +
    " " +
    e.role +
    " " +
    JSON.stringify(e.label) +
    (e.state ? " [" + e.state + "]" : "") +
    (e.actions.length ? " → " + e.actions.join(", ") : "")
  );
}
export function fold(raw, { type = "auto", goal = "", budget = 2048 } = {}) {
  if (
    typeof raw !== "string" ||
    new TextEncoder().encode(raw).length > MAX_BYTES
  )
    throw Error("Expected UTF-8 text up to 1 MiB");
  if (raw.includes("\0")) throw Error("Binary input is unsupported");
  if (!Number.isSafeInteger(budget) || budget < 1 || budget > 1000000)
    throw Error("Budget must be an integer from 1 to 1000000");
  if (typeof goal !== "string" || goal.length > 512)
    throw Error("Goal must be at most 512 characters");
  if (type === "auto") type = detect(raw);
  const all = [],
    used = new Set(),
    occurrences = new Map();
  const words = [
    ...new Set(goal.toLowerCase().match(/[\p{L}\p{N}_-]+/gu)),
  ].slice(0, 32);
  let clipped = 0,
    masked = 0;
  extract(raw, type, (key, role, label, action, state = "") => {
    if (all.length >= 10000)
      throw Error("Over 10,000 elements. Split the input.");
    role =
      clean(role)
        .replace(/[^\p{L}\p{N}_-]/gu, "")
        .slice(0, 32) || "text";
    label = clean(label);
    state = clean(state);
    if (state.length > 500) {
      state = state.slice(0, 499) + "…";
      clipped++;
    }
    if (label.includes("[redacted]") || state.includes("[redacted]")) masked++;
    if (label.length > 500) {
      label = label.slice(0, 499) + "…";
      clipped++;
    }
    const base = type + "|" + clean(key);
    let index = occurrences.get(base) ?? 0,
      id;
    do {
      id = hash(base + "|" + index++);
    } while (used.has(id));
    occurrences.set(base, index);
    used.add(id);
    const element = {
      id,
      role,
      label,
      state,
      actions: [action]
        .flat()
        .filter(Boolean)
        .map((a) => clean(a).slice(0, 100))
        .slice(0, 50),
    };
    if (type === "source" && key.startsWith("node:"))
      element.sourceId = clean(key.slice(5)).slice(0, 256);
    const content = [role, label, state, action].join(" ").toLowerCase();
    const hits = words.filter((word) => content.includes(word)).length;
    const priority =
      hits * 100 +
      (role === "error"
        ? 10
        : element.actions.length
          ? 6
          : role === "heading" || role === "warning"
            ? 4
            : 1);
    all.push({
      element,
      priority,
      hits,
      position: all.length,
      line: line(element),
    });
  });
  const ranked = [...all].sort((a, b) => b.priority - a.priority);
  const selected = [];
  let remaining = budget;
  for (const item of ranked) {
    if (remaining < 1) break;
    const size = tokens((selected.length ? "\n" : "") + item.line);
    if (size <= remaining) {
      selected.push(item);
      remaining -= size;
    }
  }
  if (!words.length) selected.sort((a, b) => a.position - b.position);
  let compact = selected.map((s) => s.line).join("\n");
  while (tokens(compact) > budget) {
    selected.pop();
    compact = selected.map((s) => s.line).join("\n");
  }
  const input = tokens(raw),
    output = tokens(compact);
  return {
    schema: "envfold/1",
    type,
    elements: selected.map((s) => s.element),
    compact,
    stats: {
      encoding: "o200k_base",
      input,
      output,
      budget,
      saved: input ? Math.round(1000 * (1 - output / input)) / 10 : 0,
      total: all.length,
      omitted: all.length - selected.length,
      matched: all.filter((a) => a.hits).length,
      masked,
      clipped,
    },
  };
}
export function diff(before, after) {
  const old = new Map(before.elements.map((e) => [e.id, e])),
    current = new Map(after.elements.map((e) => [e.id, e]));
  const added = [],
    removed = [],
    changed = [];
  for (const [id, e] of current) {
    if (!old.has(id)) added.push(e);
    else if (JSON.stringify(old.get(id)) !== JSON.stringify(e))
      changed.push({ before: old.get(id), after: e });
  }
  for (const [id, e] of old) if (!current.has(id)) removed.push(e);
  return {
    schema: "envfold/diff/1",
    added,
    removed,
    changed,
    partial: Boolean(
      before.stats.discovery?.incomplete ||
      after.stats.discovery?.incomplete ||
      before.stats.discovery?.unavailable ||
      after.stats.discovery?.unavailable ||
      before.stats.omitted ||
      after.stats.omitted ||
      before.stats.clipped ||
      after.stats.clipped,
    ),
    compact: [
      ...removed.map((e) => "- " + line(e)),
      ...changed.flatMap((e) => ["- " + line(e.before), "+ " + line(e.after)]),
      ...added.map((e) => "+ " + line(e)),
    ].join("\n"),
  };
}
