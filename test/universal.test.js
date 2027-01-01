import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import Anthropic from "@anthropic-ai/sdk";
import { Ollama } from "ollama";
import { ask } from "envfold/ask";
import { startProxy } from "envfold/proxy";
import {
  wrapTool,
  compactToolResult,
  withEnvfold,
  optimizeRequest,
} from "envfold/agent";
const html = await readFile("examples/checkout.html", "utf8");

async function local(t, options = {}) {
  const received = [];
  const server = createServer(async (req, res) => {
    let data = "";
    for await (const chunk of req) data += chunk;
    const payload = data ? JSON.parse(data) : null;
    received.push({
      payload,
      path: req.url,
      key: req.headers["x-api-key"],
      authorization: req.headers.authorization,
    });
    if (req.url === "/sse") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: first\n\n");
      res.end("data: [DONE]\n\n");
      return;
    }
    if (req.url === "/error") {
      res.writeHead(429);
      res.end("limited");
      return;
    }
    res.setHeader("content-type", "application/json");
    const body = req.url.includes("messages")
      ? {
          type: "message",
          role: "assistant",
          content: [{ type: "text", text: "claude fixture" }],
        }
      : req.url === "/api/chat"
        ? {
            message: { role: "assistant", content: "ollama fixture" },
            done: true,
          }
        : req.url === "/private"
          ? { result: "private fixture" }
          : { choices: [{ message: { content: "chat fixture" } }] };
    res.end(JSON.stringify(body));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const upstream = "http://127.0.0.1:" + server.address().port;
  const proxy = startProxy({ upstream, port: 0, ...options });
  await once(proxy, "listening");
  t.after(() => {
    proxy.close();
    server.close();
    proxy.closeAllConnections();
    server.closeAllConnections();
  });
  return {
    received,
    upstream,
    url: "http://127.0.0.1:" + proxy.address().port,
  };
}
test("tool wrapper never needs a model name, SDK or a network call", async () => {
  const sync = wrapTool((text) => text);
  assert.match(sync(html), /Place order/);
  assert(sync(html).length < html.length);
  assert.equal(sync("hello"), "hello");
  const asyncTool = wrapTool(async () => html);
  assert.equal(await asyncTool(), sync(html));
  assert.equal(
    compactToolResult(html, { count: (s) => s.length, budget: 600 }),
    sync(html),
  );
  const err = wrapTool(() => {
    throw Error("tool failed");
  });
  assert.throws(err, /tool failed/);
});
test("private request via CLI and custom client method modifies only selected fields", () => {
  const req = {
    model: "never-seen-before",
    events: [{ observation: html, other: html }, { observation: "OK" }],
  };
  const out = JSON.parse(
    execFileSync(
      process.execPath,
      ["src/cli.js", "optimize", "--field", "events.*.observation"],
      { input: JSON.stringify(req) },
    ),
  );
  assert.equal(out.events[0].other, html);
  assert.match(out.events[0].observation, /Envfold/);
  const client = withEnvfold(
    { run: { infer: (payload) => payload } },
    {
      methods: ["run.infer"],
      transform: (p, compact) => ({
        ...p,
        events: p.events.map((e) => ({
          ...e,
          observation: compact(e.observation),
        })),
      }),
    },
  );
  assert.deepEqual(client.run.infer(req), out);
  assert.deepEqual(optimizeRequest(req), req);
});
test("Anthropic Messages SDK over proxy preserves IDs, system text, errors and nontext blocks", async (t) => {
  const { url, received } = await local(t);
  const client = new Anthropic({
    baseURL: url,
    apiKey: "fixture-only",
    maxRetries: 0,
  });
  const data = {
    model: "any-model",
    max_tokens: 90,
    system: html,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "x",
            content: [{ type: "text", text: html }],
          },
          {
            type: "tool_result",
            tool_use_id: "y",
            content: html,
            is_error: true,
          },
          { type: "text", text: html },
        ],
      },
    ],
  };
  const result = await client.messages.create(data);
  assert.equal(result.content[0].text, "claude fixture");
  assert.equal(received[0].authorization, "Bearer fixture-only");
  const { system, messages } = received[0].payload;
  assert.equal(system, html);
  assert.equal(messages[0].content[0].tool_use_id, "x");
  assert.match(messages[0].content[0].content[0].text, /Envfold/);
  assert.equal(messages[0].content[1].content, html);
  assert.equal(messages[0].content[2].text, html);
  assert.deepEqual(
    withEnvfold({ messages: { create: (p) => p } }).messages.create(data)
      .messages,
    messages,
  );
  const answer = await ask(
    "결제",
    { provider: "anthropic", source: "examples/checkout.html", model: "any" },
    client,
  );
  assert.equal(answer.answer, "claude fixture");
});
test("Ollama SDK and unknown model IDs work over a local relay", async (t) => {
  const { url, received } = await local(t);
  const client = new Ollama({ host: url });
  const req = {
    model: "private/unknown:1",
    messages: [{ role: "tool", content: html }],
    stream: false,
  };
  const res = await client.chat(req);
  assert.equal(res.message.content, "ollama fixture");
  assert.equal(received[0].payload.model, req.model);
  assert.match(received[0].payload.messages[0].content, /Envfold/);
  const direct = withEnvfold({ chat: (p) => p });
  assert.equal(
    direct.chat(req).messages[0].content,
    received[0].payload.messages[0].content,
  );
});
test("Converse toolResult block keeps the nested reference", () => {
  const req = {
    messages: [
      {
        role: "user",
        content: [
          { toolResult: { toolUseId: "x", content: [{ text: html }] } },
        ],
      },
    ],
  };
  const result = optimizeRequest(req).messages[0].content[0].toolResult;
  assert.equal(result.toolUseId, "x");
  assert.match(result.content[0].text, /Envfold/);
});
test("proxy handles private JSON, text streams and error statuses", async (t) => {
  const { url, received } = await local(t, { fields: ["events.*.data"] });
  const cfg = {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer test",
    },
    body: JSON.stringify({
      events: [{ data: html }],
      messages: [{ role: "tool", content: html }],
    }),
  };
  const res = await fetch(url + "/sse", cfg);
  assert.equal(await res.text(), "data: first\n\ndata: [DONE]\n\n");
  assert.equal(received[0].authorization, "Bearer test");
  assert.match(received[0].payload.events[0].data, /Envfold/);
  assert.equal(received[0].payload.messages[0].content, html);
  assert.equal((await fetch(url + "/error", cfg)).status, 429);
  assert.equal(
    (
      await fetch(url + "/sse", {
        ...cfg,
        headers: { ...cfg.headers, origin: "https://example.org" },
      })
    ).status,
    403,
  );
  assert.equal((await fetch(url + "/sse", { ...cfg, body: "{" })).status, 400);
  assert.equal(received.length, 2);
  assert.throws(() => startProxy({ upstream: "http://example.org" }), /HTTPS/);
});
test("ask accepts arbitrary chat providers, local endpoints and custom protocols", async (t) => {
  const { upstream, received } = await local(t);
  for (const [provider, path, expected] of [
    ["anything", "/v1/chat/completions", "chat fixture"],
    ["ollama", "/api/chat", "ollama fixture"],
    ["./examples/provider.mjs", "/private", "private fixture"],
  ]) {
    const result = await ask("배터리 잔량", {
      provider,
      endpoint: upstream + path,
      source: "examples/robot.json",
      model: "custom-001",
    });
    assert.equal(result.answer, expected);
    assert.match(JSON.stringify(received.at(-1).payload), /Battery/);
  }
});
