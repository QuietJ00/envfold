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
  { budget = 1024, goal, minimum = 128, onReport } = {},
) {
  const reserve = tokens("[Envfold: partial]\n");
  const query = keywords(goal ?? lastQuery(request));
  const report = {
    encoding: "o200k_base",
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
    const n = snap.stats.input;
    report.before += n;
    const clipped = Boolean(snap.stats.omitted || snap.stats.clipped);
    const text =
      (clipped ? "[Envfold: partial]\n" : "[Envfold]\n") + snap.compact;
    const size = tokens(text);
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
  const next = { ...request };
  if (Array.isArray(request.input))
    next.input = request.input.map((item) =>
      item?.type === "function_call_output"
        ? { ...item, output: toolResult(item.output) }
        : item,
    );
  if (Array.isArray(request.messages))
    next.messages = request.messages.map((item) =>
      item?.role === "tool"
        ? { ...item, content: toolResult(item.content) }
        : item,
    );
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
    "chat.completions.create",
    "models.generateContent",
    "models.generateContentStream",
  ]);
  const children = new Set(["responses", "chat", "chat.completions", "models"]);
  function wrap(target, path = "") {
    return new Proxy(target, {
      get(t, key) {
        const value = Reflect.get(t, key, t);
        const name = path ? path + "." + String(key) : String(key);
        if (value && children.has(name)) return wrap(value, name);
        if (typeof value !== "function") return value;
        if (!methods.has(name)) return value.bind(t);
        return (params, ...rest) =>
          value.call(t, optimizeRequest(params, options), ...rest);
      },
    });
  }
  return wrap(client);
}
