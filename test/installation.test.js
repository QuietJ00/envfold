import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "jsonc-parser";
import { tokens } from "../src/core.js";

const html = readFileSync("examples/checkout.html", "utf8");
const cli = resolve("src/cli.js");
function sandbox(t) {
  const home = mkdtempSync(join(tmpdir(), "envfold user's test-"));
  const env = {
    HOME: home,
    PATH: "/usr/bin:/bin",
    CODEX_HOME: join(home, "my codex"),
  };
  const run = (...args) =>
    JSON.parse(
      execFileSync(process.execPath, [cli, ...args, "--json"], {
        env,
        cwd: home,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
  const settings = (name) =>
    join(
      home,
      name === "codex" ? "my codex/hooks.json" : "." + name + "/settings.json",
    );
  const get = (name) => parse(readFileSync(settings(name), "utf8"));
  const hook = (name, event) => {
    const command = Object.values(get(name).hooks)
      .flat()
      .flatMap((g) => g.hooks)
      .find((h) => h.command?.includes("hook.cjs")).command;
    return JSON.parse(
      execFileSync("/bin/sh", ["-c", command], {
        input: JSON.stringify(event),
        encoding: "utf8",
        env,
        cwd: home,
      }),
    );
  };
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return { home, env, run, get, settings, hook };
}
test("setup preview, detection, idempotence, preserving settings and scoped uninstall", (t) => {
  const { home, run, settings, get } = sandbox(t);
  mkdirSync(join(home, ".claude"));
  const before = {
    theme: "dark",
    hooks: {
      PostToolUse: [
        {
          matcher: "Example",
          hooks: [{ type: "command", command: "echo keep" }],
        },
      ],
    },
  };
  writeFileSync(
    settings("claude"),
    "// preserve this comment\n" + JSON.stringify(before, null, 2),
  );
  assert.deepEqual(
    run("install", "--dry-run").results.map((r) => r.client),
    ["claude"],
  );
  assert(!existsSync(join(home, ".envfold")));
  run("install");
  run("install");
  assert.equal(get("claude").hooks.PostToolUse.length, 2);
  assert(
    readFileSync(settings("claude"), "utf8").includes("preserve this comment"),
  );
  const after = get("claude");
  after.theme = "new-setting";
  writeFileSync(settings("claude"), JSON.stringify(after));
  run("uninstall");
  assert.deepEqual(get("claude"), { ...before, theme: "new-setting" });
  assert.equal(run("uninstall").results.length, 0);
  assert(!existsSync(join(home, ".envfold/auto")));
});
test("standalone command hooks run on ordinary results with no prompt, key, network or project dependency", (t) => {
  const { run, home, hook, settings } = sandbox(t);
  run("install", "--all");
  const post = {
    hook_event_name: "PostToolUse",
    tool_name: "Bash",
    tool_input: { command: "cat checkout.html" },
    tool_response: html,
  };
  const codex = hook("codex", post);
  assert.equal(codex.decision, "block");
  assert.match(codex.reason, /Place order/);
  assert(tokens(codex.reason) < tokens(html));
  const claude = hook("claude", {
    ...post,
    tool_response: {
      stdout: html,
      stderr: "",
      isImage: false,
      interrupted: false,
    },
  });
  assert.match(
    claude.hookSpecificOutput.updatedToolOutput.stdout,
    /Place order/,
  );
  assert.equal(claude.hookSpecificOutput.updatedToolOutput.stderr, "");
  const gemini = hook("gemini", {
    hook_event_name: "AfterTool",
    tool_name: "run_shell_command",
    tool_response: { llmContent: html },
  });
  assert.equal(gemini.decision, "deny");
  assert.match(gemini.reason, /Place order/);
  assert.deepEqual(hook("codex", { ...post, tool_response: "hello" }), {});
  assert.deepEqual(
    hook("claude", {
      ...post,
      tool_response: { stdout: html, stderr: "error" },
    }),
    {},
  );
  assert.deepEqual(
    hook("codex", { ...post, hook_event_name: "PreToolUse" }),
    {},
  );
  assert.deepEqual(
    hook("codex", {
      ...post,
      tool_input: { command: "ENVFOLD_RAW=1 cat page" },
    }),
    {},
  );
  assert.deepEqual(
    hook("codex", { ...post, tool_response: { exit_code: 1, stdout: html } }),
    {},
  );
  assert.deepEqual(
    hook("codex", {
      ...post,
      tool_response: "const text = 1;\n" + "abcdef".repeat(500),
    }),
    {},
  );
  const log = readFileSync(join(home, ".envfold/auto/counts.ndjson"), "utf8");
  assert.doesNotMatch(log, /checkout|cat |order/i);
  assert.equal(
    run("status").results.filter((x) => x.counts?.rewrites === 1).length,
    3,
  );
  run("uninstall");
  for (const client of ["claude", "codex", "gemini"])
    assert(!existsSync(settings(client)));
});
test("OpenCode and Pi plugins rewrite eligible output and preserve errors", async (t) => {
  const { run } = sandbox(t);
  const { results } = run("install", "--clients", "opencode,pi");
  const { Envfold } = await import(pathToFileURL(results[0].path));
  const opencode = await Envfold();
  const out = { output: html };
  await opencode["tool.execute.after"]({ tool: "bash" }, out);
  assert.match(out.output, /Envfold/);
  const { default: pi } = await import(pathToFileURL(results[1].path));
  let action;
  pi({
    on: (event, handler) => {
      assert.equal(event, "tool_result");
      action = handler;
    },
  });
  const payload = { toolName: "bash", content: [{ type: "text", text: html }] };
  assert.match((await action(payload)).content[0].text, /Envfold/);
  assert.equal(await action({ ...payload, isError: true }), undefined);
  run("uninstall");
  for (const file of results) assert(!existsSync(file.path));
});
test("install rejects damaged settings before changing any clients, respects later edits", (t) => {
  const { home, run, settings, get } = sandbox(t);
  mkdirSync(join(home, ".claude"));
  writeFileSync(settings("claude"), "{bad");
  assert.throws(() => run("install", "--all"));
  assert(!existsSync(settings("codex")));
  assert.equal(readFileSync(settings("claude"), "utf8"), "{bad");
  writeFileSync(settings("claude"), "{}");
  run("install", "--all");
  const doc = get("claude");
  doc.hooks.PostToolUse[0].hooks[0].command = "edited-by-owner";
  writeFileSync(settings("claude"), JSON.stringify(doc));
  assert.throws(() => run("uninstall"));
  assert(existsSync(settings("codex")));
  assert.deepEqual(get("claude"), doc);
});
test("only bulky results shrink and JSON numbers stay exact", (t) => {
  const { run, hook } = sandbox(t);
  run("install", "--clients", "claude");
  const apply = (stdout) =>
    hook("claude", {
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
      tool_response: { stdout, stderr: "" },
    }).hookSpecificOutput.updatedToolOutput.stdout;
  const log = "syncing files\n".repeat(600) + "completed";
  assert.match(apply(log), /×600 identical lines.*\ncompleted/);
  const json = JSON.stringify(
    Array.from({ length: 50 }, () => ({ a: 1, b: 2 })),
    null,
    4,
  ).replaceAll(": 2", ": 9007199254740993");
  const minified = apply(json);
  assert.match(minified, /9007199254740993/);
  assert.deepEqual(
    JSON.parse(minified.slice(minified.indexOf("\n") + 1)),
    JSON.parse(json),
  );
});
