// Built-in wire formats and a provider-neutral extension point.
// A custom provider is a trusted local module, never a string from model input.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { destination } from "./proxy.js";

async function send(url, payload, headers) {
  const res = await fetch(destination(url), {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw Error("Provider HTTP " + res.status);
  return res.json();
}
const formats = {
  openai: {
    build: ({ model, system, input }) => ({
      model,
      store: false,
      instructions: system,
      input,
    }),
    async run(payload, { client }) {
      const api =
        client ?? new (await import("openai")).default({ maxRetries: 0 });
      const r = await api.responses.create(payload);
      return { answer: r.output_text, usage: r.usage };
    },
  },
  gemini: {
    build: ({ model, system, input }) => ({
      model,
      contents: input,
      config: { systemInstruction: system },
    }),
    async run(payload, { client }) {
      const api =
        client ??
        new (await import("@google/genai")).GoogleGenAI({
          apiKey: process.env.GEMINI_API_KEY,
        });
      const r = await api.models.generateContent(payload);
      return { answer: r.text, usage: r.usageMetadata };
    },
  },
  anthropic: {
    build: ({ model, system, input }) => ({
      model,
      system,
      max_tokens: 2048,
      messages: [{ role: "user", content: input }],
    }),
    async run(payload, { client }) {
      const api =
        client ??
        new (await import("@anthropic-ai/sdk")).default({ maxRetries: 0 });
      const r = await api.messages.create(payload);
      return {
        answer: r.content
          ?.filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("\n"),
        usage: r.usage,
      };
    },
  },
};
function chat(ollama) {
  return {
    build: ({ model, system, input }) => ({
      model,
      stream: false,
      messages: [
        { role: "system", content: system },
        { role: "user", content: input },
      ],
    }),
    async run(payload, { endpoint }) {
      const url =
        endpoint ?? (ollama ? "http://127.0.0.1:11434/api/chat" : undefined);
      const key = process.env.ENVFOLD_API_KEY;
      const r = await send(
        url,
        payload,
        key ? { authorization: "Bearer " + key } : {},
      );
      return ollama
        ? {
            answer: r.message?.content,
            usage: { input: r.prompt_eval_count, output: r.eval_count },
          }
        : { answer: r.choices?.[0]?.message?.content, usage: r.usage };
    },
  };
}
export async function getProvider(provider, endpoint) {
  if (provider.endsWith(".mjs") || provider.endsWith(".js")) {
    const mod = await import(pathToFileURL(resolve(provider)).href);
    if (typeof mod.build !== "function" || typeof mod.run !== "function")
      throw Error("Provider module must export build and run");
    return mod;
  }
  if (Object.hasOwn(formats, provider)) {
    if (endpoint)
      throw Error(
        "Use --provider chat with a custom chat endpoint, or a provider module",
      );
    return formats[provider];
  }
  if (provider === "ollama") return chat(true);
  if (provider === "chat" || endpoint) return chat(false);
  throw Error(
    "Supply --endpoint for a chat-compatible service, or use --provider ./custom.mjs",
  );
}
