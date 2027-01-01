import test from "node:test";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";
import { withEnvfold, optimizeRequest } from "envfold/agent";
import { ask } from "../src/ask.js";
import { tokens } from "envfold";
const html = await readFile("examples/checkout.html", "utf8");

test("keeps instructions, IDs, errors, small outputs and the original request", () => {
  const messages = [
    { role: "system", content: html },
    { role: "user", content: "결제 진행 방법" },
    { role: "tool", tool_call_id: "t1", content: html },
    { role: "tool", tool_call_id: "t2", content: "ok" },
  ];
  const next = optimizeRequest({ messages }, { budget: 64 });
  assert.equal(messages[2].content, html);
  assert.equal(next.messages[0].content, html);
  assert.equal(next.messages[2].tool_call_id, "t1");
  assert.equal(next.messages[3].content, "ok");
  assert.match(next.messages[2].content, /Place order/);
  assert(tokens(next.messages[2].content) <= 64);
  const error = {
    contents: [
      { parts: [{ functionResponse: { response: { error: html } } }] },
    ],
  };
  assert.deepEqual(optimizeRequest(error), error);
});
test("SDK requests reach a local HTTP endpoint with compacted context for both providers", async (t) => {
  const sent = [],
    reports = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    sent.push(JSON.parse(body));
    res.setHeader("Content-Type", "application/json");
    if (req.url.includes("generateContent"))
      res.end(
        JSON.stringify({
          candidates: [
            { content: { role: "model", parts: [{ text: "mock answer" }] } },
          ],
        }),
      );
    else
      res.end(
        JSON.stringify({
          object: "response",
          output: [
            {
              type: "message",
              role: "assistant",
              content: [{ type: "output_text", text: "mock answer" }],
            },
          ],
        }),
      );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  const config = { onReport: (r) => reports.push(r) };
  const o = withEnvfold(
    new OpenAI({ apiKey: "local-test", baseURL: url, maxRetries: 0 }),
    config,
  );
  const g = withEnvfold(
    new GoogleGenAI({ apiKey: "local-test", httpOptions: { baseUrl: url } }),
    config,
  );
  await o.responses.create({
    model: "test",
    input: [
      { role: "user", content: "How do I pay?" },
      { type: "function_call_output", call_id: "call_1", output: html },
    ],
  });
  await g.models.generateContent({
    model: "test",
    contents: [
      { role: "user", parts: [{ text: "How do I pay?" }] },
      {
        role: "user",
        parts: [
          {
            functionResponse: {
              id: "call_1",
              name: "read_page",
              response: { output: html },
            },
          },
        ],
      },
    ],
  });
  assert.equal(sent[0].input[1].call_id, "call_1");
  assert.equal(sent[0].input[0].content, "How do I pay?");
  const fn = sent[1].contents[1].parts[0].functionResponse;
  assert.equal(fn.name, "read_page");
  assert.match(fn.response.output, /Place order/);
  assert.equal(fn.response.output, sent[0].input[1].output);
  assert.equal(reports.length, 2);
  for (const report of reports) {
    assert.equal(report.before, 378);
    assert(report.after < 160);
    assert.equal(report.compressed, 1);
    assert.equal(report.partial, 0);
  }
  console.log("Tool output counts", reports);
  for (const [provider, client] of [
    ["openai", o],
    ["gemini", g],
  ]) {
    const answer = await ask(
      "로봇 배터리는?",
      { source: "examples", provider, model: "test", budget: 80 },
      client,
    );
    assert.equal(answer.answer, "mock answer");
    assert.match(JSON.stringify(sent.at(-1)), /Battery/);
  }
  assert.equal(sent.length, 4);
});

test("mixed media stays intact and structured Gemini observations can be shortened", () => {
  const image = { type: "input_image", image_url: "data:image/png;base64,AAA" };
  const req = {
    input: [
      {
        type: "function_call_output",
        call_id: "1",
        output: [image, { type: "input_text", text: html }],
      },
    ],
  };
  const [pic, txt] = optimizeRequest(req).input[0].output;
  assert.equal(pic, image);
  assert.match(txt.text, /Envfold/);
  const output = {
    schema: "envfold/source/1",
    nodes: Array.from({ length: 30 }, (_, i) => ({
      id: String(i),
      role: "sensor",
      label: "Thermometer " + i,
      state: 21,
    })),
  };
  const gemini = {
    contents: [
      {
        parts: [{ functionResponse: { name: "sensor", response: { output } } }],
      },
    ],
  };
  assert.match(
    optimizeRequest(gemini).contents[0].parts[0].functionResponse.response
      .output,
    /Thermometer/,
  );
});
