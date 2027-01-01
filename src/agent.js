// Middleware for existing tool-calling applications. No provider or filesystem access.
import { fold, tokens, MAX_BYTES } from "./core.js";

function lastQuery(request) {
  const items = request.messages ?? request.input ?? request.contents;
  if (!Array.isArray(items)) return "";
  for (let i = items.length - 1; i >= 0; i--) {
    const m = items[i];
    if (m?.role !== "user") continue;
    const text =
      typeof m.content === "string"
        ? m.content
        : (m.parts ?? m.content ?? [])
            .map?.((part) => part?.text)
            .filter(Boolean)
            .join(" ");
    if (text) return text;
  }
  return "";
}

export function keywords(query) {
  const aliases = {
    배터리: "battery",
    로그인: "login",
    결제: "checkout payment order",
    pay: "payment checkout order",
    배송: "shipping",
    주문: "order",
    주소: "address",
    오류: "error",
    에러: "error",
    실패: "failed",
    온도: "temperature",
    메모리: "memory",
    비밀번호: "password",
  };
  const extra = Object.entries(aliases)
    .filter(([word]) => query.toLowerCase().includes(word))
    .map(([, v]) => v);
  return [...extra, query].join(" ").slice(0, 512);
}

// Keep orchestration metadata intact. Only replace textual tool payloads.
export function optimizeRequest(
  request,
  {
    budget = 1024,
    goal,
    minimum = 128,
    onReport,
    fields = [],
    transform,
    count = tokens,
  } = {},
) {
  const reserve = tokens("[Envfold: partial]\n");
  const query = keywords(goal ?? lastQuery(request));
  const report = {
    encoding: count === tokens ? "o200k_base" : "custom",
    checked: 0,
    compressed: 0,
    before: 0,
    after: 0,
    partial: 0,
  };
  function compact(value) {
    if (typeof value !== "string" || value.length > MAX_BYTES || !value.trim())
      return value;
    let snap;
    try {
      snap = fold(value, { budget: budget - reserve, goal: query });
    } catch {
      return value;
    }
    report.checked++;
    const n = count === tokens ? snap.stats.input : count(value);
    report.before += n;
    const clipped = Boolean(snap.stats.omitted || snap.stats.clipped);
    const text =
      (clipped ? "[Envfold: partial]\n" : "[Envfold]\n") + snap.compact;
    const size = count(text);
    if (n >= minimum && snap.compact && size < n && size <= budget) {
      report.after += size;
      report.compressed++;
      if (clipped) report.partial++;
      return text;
    }
    report.after += n;
    return value;
  }
  function toolResult(value) {
    if (!Array.isArray(value)) return compact(value);
    return value.map((part) =>
      ["input_text", "text"].includes(part?.type)
        ? { ...part, text: compact(part.text) }
        : part,
    );
  }
  // A caller-supplied mapper or a list of paths is a complete alternative
  // to automatic field detection. Never search arbitrary prompt strings.
  if (transform || fields.length) {
    const next = transform
      ? transform(request, compact)
      : fields.reduce(
          (data, p) => mapField(data, p.split("."), compact),
          request,
        );
    onReport?.(report);
    return next;
  }
  const next = { ...request };
  if (Array.isArray(request.input))
    next.input = request.input.map((item) =>
      item?.type === "function_call_output"
        ? { ...item, output: toolResult(item.output) }
        : item,
    );
  if (Array.isArray(request.messages))
    next.messages = request.messages.map((item) => {
      if (["tool", "function"].includes(item?.role))
        return { ...item, content: toolResult(item.content) };
      if (item?.role !== "user" || !Array.isArray(item.content)) return item;
      return {
        ...item,
        content: item.content.map((block) => {
          if (block?.type === "tool_result" && !block.is_error)
            return { ...block, content: toolResult(block.content) };
          const result = block?.toolResult;
          if (result?.status === "error" || !Array.isArray(result?.content))
            return block;
          return {
            ...block,
            toolResult: {
              ...result,
              content: result.content.map((x) =>
                typeof x?.text === "string"
                  ? { ...x, text: compact(x.text) }
                  : x,
              ),
            },
          };
        }),
      };
    });
  if (Array.isArray(request.contents))
    next.contents = request.contents.map((content) => {
      if (!Array.isArray(content?.parts)) return content;
      return {
        ...content,
        parts: content.parts.map((part) => {
          const fn = part?.functionResponse;
          if (
            !fn?.response ||
            fn.response.error !== undefined ||
            !Object.hasOwn(fn.response, "output")
          )
            return part;
          if (typeof fn.response.output === "object") {
            const raw = JSON.stringify(fn.response.output);
            const shorter = compact(raw);
            if (shorter === raw) return part;
            return {
              ...part,
              functionResponse: {
                ...fn,
                response: { ...fn.response, output: shorter },
              },
            };
          }
          return {
            ...part,
            functionResponse: {
              ...fn,
              response: { ...fn.response, output: compact(fn.response.output) },
            },
          };
        }),
      };
    });
  onReport?.(report);
  return next;
}

// Preserve the SDK return value (including streaming and OpenAI APIPromise).
export function withEnvfold(client, options = {}) {
  const methods = new Set([
    "responses.create",
    "messages.create",
    "messages.stream",
    "chat",
    ...(options.methods ?? []),
    "chat.completions.create",
    "models.generateContent",
    "models.generateContentStream",
  ]);
  const children = new Set();
  for (const method of methods) {
    const path = method.split(".");
    while (path.length > 1) {
      path.pop();
      children.add(path.join("."));
    }
  }
  function wrap(target, path = "") {
    return new Proxy(target, {
      get(t, key) {
        const value = Reflect.get(t, key, t);
        const name = path ? path + "." + String(key) : String(key);
        if (value && typeof value === "object" && children.has(name))
          return wrap(value, name);
        if (typeof value !== "function") return value;
        if (!methods.has(name)) return value.bind(t);
        return (params, ...rest) =>
          value.call(t, optimizeRequest(params, options), ...rest);
      },
    });
  }
  return wrap(client);
}

// Dotted selectors are explicit and match only own properties. A wildcard
// traverses an array. No property is created when a selector misses.
function mapField(value, path, compact) {
  if (!path.length) return compact(value);
  if (value === null || typeof value !== "object") return value;
  const [key, ...rest] = path;
  if (key === "*")
    return Array.isArray(value)
      ? value.map((v) => mapField(v, rest, compact))
      : value;
  if (
    !Object.hasOwn(value, key) ||
    ["__proto__", "prototype", "constructor"].includes(key)
  )
    return value;
  if (Array.isArray(value))
    return value.map((v, i) =>
      String(i) === key ? mapField(v, rest, compact) : v,
    );
  return { ...value, [key]: mapField(value[key], rest, compact) };
}

// Tool-side integration if the model transport cannot be intercepted.
export function compactToolResult(text, options = {}) {
  return optimizeRequest(
    { text },
    { ...options, fields: ["text"], transform: undefined },
  ).text;
}

export function wrapTool(tool, options = {}) {
  return function (...args) {
    const finish = (value) => compactToolResult(value, options);
    const result = tool.apply(this, args);
    return typeof result?.then === "function"
      ? result.then(finish)
      : finish(result);
  };
}
