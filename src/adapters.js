import { fromSource } from "./source.js";
import { parse as parseHtml } from "parse5";
import { parse as parseYaml } from "yaml";

const compact = (value) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
const sensitive =
  /password|passwd|secret|token|api[-_ ]?key|authorization|cookie|private[-_ ]?key|session[-_ ]?id|credential|access[-_ ]?key|^pwd$/i;
const hidden = "[redacted]";
export function mask(text) {
  return String(text)
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g,
      hidden,
    )
    .replace(/\b(?:bearer|basic)\s+[^\s,;]+/gi, hidden)
    .replace(
      /\b(?:sk-[\w-]{10,}|gh[pousr]_[\w-]{10,}|github_pat_[\w-]+|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g,
      hidden,
    )
    .replace(
      /((?:cookie|authorization|password|passwd|pwd|secret|token|api[-_ ]?key|private[-_ ]?key|session[-_ ]?id|credential|access[-_ ]?key)["']?\s*[:=]\s*).*/gi,
      "$1" + hidden,
    )
    .replace(/(https?:\/\/)[^/\s@]+@/gi, "$1" + hidden + "@");
}
export function detect(raw) {
  const s = raw.trimStart();
  if (/^<(?:!doctype|!--|[a-z][\w-]*(?:\s|\/?>))/i.test(s)) return "html";
  if (!s.startsWith("{") && /^(?:---\s*)?(?:openapi|swagger)\s*:/m.test(s))
    return "openapi";
  if (s.startsWith("{") || s.startsWith("[")) {
    try {
      const obj = JSON.parse(s);
      return obj?.schema === "envfold/source/1"
        ? "source"
        : obj?.openapi || obj?.swagger
          ? "openapi"
          : "json";
    } catch {
      if (s.startsWith("{") || /^\[\s*[{"]/.test(s)) return "json";
    }
  }
  return "text";
}

const roles = {
  a: "link",
  button: "button",
  textarea: "textbox",
  select: "combobox",
  summary: "button",
  img: "image",
  p: "text",
  li: "item",
  tr: "row",
  pre: "code",
  blockquote: "quote",
  output: "status",
  option: "option",
  legend: "heading",
};
const inputs = {
  submit: "button",
  button: "button",
  reset: "button",
  checkbox: "checkbox",
  radio: "radio",
  range: "slider",
  number: "spinbutton",
  file: "file",
  search: "searchbox",
};
const actions = {
  button: "click",
  link: "open",
  textbox: "fill",
  searchbox: "fill",
  checkbox: "toggle",
  switch: "toggle",
  radio: "select",
  combobox: "select",
  option: "select",
  menuitem: "click",
  tab: "click",
  slider: "set",
  spinbutton: "set",
  file: "choose",
};
function html(raw, add) {
  const root = parseHtml(raw);
  const labels = new Map(),
    names = new Map(),
    records = [];
  const stack = [{ node: root, depth: 0 }];
  while (stack.length) {
    const { node, depth, parent, inert } = stack.pop();
    if (depth > 128) throw Error("HTML exceeds 128 levels");
    const tag = node.tagName;
    const attr = Object.fromEntries(
      (node.attrs ?? []).map((a) => [a.name, a.value]),
    );
    if (
      ["head", "script", "style", "noscript", "template", "svg"].includes(
        tag,
      ) ||
      "hidden" in attr ||
      attr["aria-hidden"] === "true" ||
      /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(
        attr.style ?? "",
      ) ||
      (tag === "input" && attr.type === "hidden")
    )
      continue;
    const record = {
      node,
      tag,
      attr,
      parent,
      text: node.value || "",
      inert:
        inert || "inert" in attr || (tag === "fieldset" && "disabled" in attr),
    };
    records.push(record);
    for (let i = (node.childNodes?.length ?? 0) - 1; i >= 0; i--)
      stack.push({
        node: node.childNodes[i],
        parent: record,
        depth: depth + 1,
        inert: record.inert,
      });
  }
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    r.text = compact(r.text).slice(0, 1000);
    if (r.attr.id) names.set(r.attr.id, r.text);
    if (r.tag === "label" && r.attr.for) labels.set(r.attr.for, r.text);
    if (r.parent && r.tag !== "textarea")
      r.parent.text = (r.text + " " + r.parent.text).slice(0, 1000);
  }
  for (const r of records) {
    const { tag, attr: a, parent, text } = r;
    let role =
      a.role?.split(" ")[0] ||
      (/^h[1-6]$/.test(tag)
        ? "heading"
        : tag === "input"
          ? Object.hasOwn(inputs, a.type)
            ? inputs[a.type]
            : "textbox"
          : roles[tag]);
    if (tag === "a" && !("href" in a) && !a.role) role = "text";
    if (a.contenteditable === "true") role = "textbox";
    if (!role && r.node.nodeName === "#text" && text) {
      let p = parent;
      while (p && !p.covered) p = p.parent;
      if (!p && parent?.tag !== "label") role = "text";
    }
    if (!role || ["presentation", "none", "generic"].includes(role)) continue;
    r.covered = true;
    const action = Object.hasOwn(actions, role) ? actions[role] : null;
    const disabled =
      r.inert ||
      "disabled" in a ||
      a["aria-disabled"] === "true" ||
      ("readonly" in a && ["fill", "set"].includes(action));
    const aria = a["aria-labelledby"]
      ?.split(/\s+/)
      .map((id) => names.get(id))
      .join(" ")
      .trim();
    const field =
      ["input", "select", "textarea"].includes(tag) ||
      a.contenteditable === "true";
    const label =
      aria ||
      a["aria-label"] ||
      labels.get(a.id) ||
      (parent?.tag === "label" && parent.text) ||
      a.alt ||
      (role === "button" && tag === "input" && a.value) ||
      (!field && text) ||
      a.placeholder ||
      a.title ||
      a.name ||
      a.id ||
      (action && role);
    if (!label) continue;
    const state = [
      disabled && "disabled",
      ("required" in a || a["aria-required"] === "true") && "required",
      ("checked" in a || a["aria-checked"] === "true") && "checked",
      "selected" in a && "selected",
      a.type === "password" && "password",
      a["aria-expanded"] != null &&
        (a["aria-expanded"] === "true" ? "expanded" : "collapsed"),
    ]
      .filter(Boolean)
      .join(" ");
    add(
      a.id ? "#" + a.id : a.name ? role + ":" + a.name : role + ":" + label,
      role,
      label,
      disabled ? null : action,
      state,
    );
  }
}

const pointer = (key) => key.replaceAll("~", "~0").replaceAll("/", "~1");
function data(obj, add, path = "", depth = 0) {
  if (depth > 64) throw Error("JSON exceeds 64 levels");
  if (obj && typeof obj === "object" && Object.keys(obj).length) {
    for (const [key, v] of Object.entries(obj)) {
      const next = path + "/" + pointer(key);
      if (next.length > 2048) throw Error("JSON path too long");
      if (sensitive.test(key)) add(next, "field", next + " = " + hidden);
      else data(v, add, next, depth + 1);
    }
  } else add(path, "field", (path || "/") + " = " + JSON.stringify(obj));
}

function api(doc, add) {
  if (!doc?.paths || typeof doc.paths !== "object" || Array.isArray(doc.paths))
    throw Error("OpenAPI requires a paths object");
  if (doc.info?.title) add("title", "heading", doc.info.title);
  for (const [path, item] of Object.entries(doc.paths)) {
    for (const [key, op] of Object.entries(item ?? {})) {
      if (!/^(get|post|put|patch|delete|head|options|trace)$/i.test(key) || !op)
        continue;
      const id = key.toUpperCase() + " " + path;
      const parameters = [item.parameters, op.parameters]
        .flatMap((p) => (Array.isArray(p) ? p : []))
        .filter(Boolean);
      const params = parameters.map(
        (p) => (p.name || p.$ref || "?") + (p.required ? "*" : ""),
      );
      if (op.requestBody)
        params.push("body" + (op.requestBody.required ? "*" : ""));
      add(
        id,
        "endpoint",
        [
          id,
          op.summary || op.operationId,
          params.length ? "(" + params.join(", ") + ")" : "",
        ]
          .filter(Boolean)
          .join(" "),
        "request",
        op.deprecated ? "deprecated" : "",
      );
    }
  }
}

function text(raw, add) {
  const lines = mask(raw)
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .split(/\r?\n/);
  let last, count;
  function flush() {
    if (last)
      add(last.key, last.role, last.label, null, count > 1 ? "×" + count : "");
  }
  for (const line of lines) {
    const label = compact(line);
    if (!label) continue;
    if (last?.label === label) {
      count++;
      continue;
    }
    flush();
    const role = /\b(error|fatal|failed|exception|panic)\b|오류|실패/i.test(
      label,
    )
      ? "error"
      : /\b(warn|warning)\b|경고/i.test(label)
        ? "warning"
        : /^#{1,6} /.test(label)
          ? "heading"
          : /^\$ /.test(label)
            ? "command"
            : "text";
    last = { role, label, key: label };
    count = 1;
  }
  flush();
}

export function extract(raw, type, add) {
  if (type === "source") {
    let doc;
    try {
      doc = JSON.parse(raw);
    } catch {
      throw Error("Invalid source JSON");
    }
    return fromSource(doc, add);
  }
  if (type === "html") return html(raw, add);
  if (type === "text") return text(raw, add);
  if (type === "json" || type === "openapi") {
    let doc;
    try {
      doc =
        type === "json" || /^\s*\{/.test(raw)
          ? JSON.parse(raw)
          : parseYaml(raw, { maxAliasCount: 0, stringKeys: true });
    } catch {
      throw Error(
        type === "json" ? "Invalid JSON" : "Invalid OpenAPI JSON or YAML",
      );
    }
    return type === "json" ? data(doc, add) : api(doc, add);
  }
  if (type === "directory") {
    const entries = JSON.parse(raw);
    for (const entry of entries)
      add(
        entry.name,
        entry.dir ? "folder" : "file",
        entry.name,
        entry.dir ? "list" : "read",
        entry.dir ? "" : entry.bytes + " B",
      );
    return;
  }
  throw Error("Unknown type. Use auto, html, json, openapi, source or text");
}
