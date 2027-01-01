import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  fold,
  inspect,
  observe,
  diff,
  frame,
  track,
  tokens,
  MAX_BYTES,
} from "../src/index.js";

test("HTML handles labels, disabled controls, hidden content and actions", () => {
  const s = fold(
    '<label for="login">로그인</label><input id="login" required><button disabled>Send</button><button>Save</button><script>secret</script><p hidden>secret</p><input type="password" value="secret">',
  );
  assert.equal(s.elements.length, 4);
  assert.deepEqual(
    s.elements.map((x) => x.actions),
    [["fill"], [], ["click"], ["fill"]],
  );
  assert.match(s.compact, /로그인/);
  assert.doesNotMatch(JSON.stringify(s), /secret/);
});
test("keyed changes and omissions", () => {
  const a = inspect({ count: 1, x: "old" }),
    b = inspect({ count: 2, y: "new" });
  const delta = diff(a, b);
  assert.deepEqual(
    [delta.added.length, delta.changed.length, delta.removed.length],
    [1, 1, 1],
  );
  assert.equal(diff(a, inspect({ count: 1 }, { budget: 1 })).partial, true);
  assert.equal(diff(a, a).compact, "");
});
test("sensitive values and ANSI escapes", () => {
  for (const raw of [
    "API_KEY=not-for-output",
    "Authorization: Bearer not-for-output",
    '{"password":"not-for-output"}',
    "-----BEGIN PRIVATE KEY-----\nnot-for-output\n-----END PRIVATE KEY-----",
  ]) {
    assert.doesNotMatch(JSON.stringify(fold(raw)), /not-for-output/);
  }
  assert.equal(fold("\x1b[32mok\x1b[0m\nok").compact, "ok [×2]");
});
test("goal, tight budgets, Korean and special tokens", () => {
  const raw =
    "<h1>Other</h1><button>Cancel</button><button>결제</button><p>&lt;|endoftext|&gt;</p>";
  for (let budget = 1; budget < 70; budget++) {
    const s = fold(raw, { budget, goal: "결제" });
    assert.equal(tokens(s.compact), s.stats.output);
    assert(s.stats.output <= budget);
    if (budget > 20) assert.equal(s.elements[0].label, "결제");
  }
  assert.equal(fold("a", { budget: 1 }).compact, "a");
  assert(fold("<button>Go</button>").stats.saved < 0);
});
test("source supports arbitrary roles and state updates", async () => {
  const snap = (level) =>
    frame([
      {
        id: "r1",
        label: "N",
        role: "robot",
        state: { level },
        actions: ["dock", "move"],
      },
    ]);
  const frames = [];
  for await (const item of track([snap(1), snap(3)])) frames.push(item);
  assert.equal(frames[0].delta, null);
  assert.equal(frames[1].delta.changed[0].after.sourceId, "r1");
  assert.deepEqual(frames[1].snapshot.elements[0].actions, ["dock", "move"]);
  assert.throws(() => inspect(frame([...snap(1).nodes, ...snap(1).nodes])));
});
test("malformed and oversized inputs", () => {
  assert.throws(() => fold('{"bad":'));
  assert.throws(() => fold("a".repeat(MAX_BYTES + 1)));
  assert.throws(() => fold("foo", { budget: -1 }));
  assert.throws(() => fold("[]", { type: "openapi" }));
  assert.throws(() => fold("[".repeat(80) + "0" + "]".repeat(80)));
  assert.equal(fold("[2027-01-01] hello").type, "text");
});
test("OpenAPI JSON and YAML", async () => {
  assert.match(
    (await observe("examples/api.yaml")).compact,
    /GET \/orders.*id\*/,
  );
  assert.match(
    inspect({
      openapi: "3.0",
      paths: { "/dogs": { get: { summary: "dogs" } } },
    }).compact,
    /GET \/dogs/,
  );
});
test("local files, directories, symlinks, binary metadata and SQLite", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "envfold-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, ".env"), "SECRET");
  await writeFile(join(root, "large"), "x".repeat(MAX_BYTES + 1));
  await symlink(join(root, ".env"), join(root, "link"));
  assert.equal((await observe(root)).elements.length, 1);
  await assert.rejects(observe(join(root, "link")));
  await assert.rejects(observe(join(root, ".env")));
  assert.match((await observe(join(root, "large"))).compact, /metadata only/);
  assert.match(inspect(new Uint8Array([137, 80, 78, 71, 0])).compact, /PNG/);
  const { DatabaseSync } = await import("node:sqlite");
  const dbPath = join(root, "test.sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE dog(name TEXT); INSERT INTO dog VALUES ('Mochi')");
  db.close();
  const schema = await observe(dbPath, { adapter: "sqlite" });
  assert.match(schema.compact, /CREATE TABLE dog/);
  assert.doesNotMatch(schema.compact, /Mochi/);
});
test("plugins load only when specified", async () => {
  assert.match(
    (await observe("machine", { adapter: "./examples/system.mjs" })).compact,
    /Free RAM/,
  );
});
test("URL reader", async (t) => {
  const server = createServer((req, res) => res.end("<button>Ship</button>"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  assert.match(
    (await observe("http://127.0.0.1:" + server.address().port)).compact,
    /Ship/,
  );
});
test("stream emits NDJSON", () => {
  const out = execFileSync(process.execPath, ["src/cli.js", "stream"], {
    input: '{"x":1}\n{"x":2}\n',
    encoding: "utf8",
  });
  assert.equal(
    JSON.parse(out.trim().split("\n")[1]).compact,
    "- /x = 1\n+ /x = 2",
  );
});
test("MCP over stdio, fixed source, per-channel changes", async (t) => {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["src/cli.js", "mcp", "--source", "examples/robot.json"],
    }),
  );
  t.after(() => client.close());
  const call = async (args) =>
    (await client.callTool({ name: "envfold_observe", arguments: args }))
      .content[0].text;
  assert.match(await call({}), /Rover/);
  assert.equal(await call({ mode: "delta" }), "[no changes]");
  assert.equal(await call({ channel: "b", input: "hi", mode: "delta" }), "hi");
  assert.equal(
    await call({ channel: "b", input: "bye", mode: "delta" }),
    "- hi\n+ bye",
  );
});
test("automatic discovery, exclusion, refresh and stable diffs", async (t) => {
  const { createObserver } = await import("../src/index.js");
  const scan = createObserver();
  const dir = await mkdtemp(join(tmpdir(), "envfold-auto-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "sensor"), '{"rpm":50}');
  await writeFile(join(dir, "secret.json"), '{"pin":23}');
  await writeFile(join(dir, "panel.ui"), "<button>Save</button>");
  const first = await scan(dir);
  assert.match(first.compact, /Save/);
  assert.doesNotMatch(first.compact, /pin/);
  assert.equal(first.stats.discovery.files, 2);
  await writeFile(join(dir, "sensor"), '{"rpm":125}');
  await writeFile(join(dir, "log"), "ERROR timeout");
  const second = await scan(dir);
  const delta = diff(first, second);
  assert.match(delta.compact, /125/);
  assert.match(delta.compact, /timeout/);
  assert.doesNotMatch(delta.compact, /Save/);
  await rm(join(dir, "panel.ui"));
  assert.match(diff(second, await scan(dir)).compact, /Save/);
});
test("MCP auto can read the configured workspace without any input", async (t) => {
  const client = new Client({ name: "agent", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["src/cli.js", "mcp", "--auto", "--source", "examples"],
    }),
  );
  t.after(() => client.close());
  const response = await client.callTool({
    name: "envfold_observe",
    arguments: { goal: "Battery", budget: 100 },
  });
  assert.match(response.content[0].text, /robot.json.*Battery/);
});
