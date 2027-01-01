import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  symlinkSync,
  renameSync,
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
      {
        codex: "my codex/hooks.json",
        antigravity: ".gemini/config/hooks.json",
        copilot: ".copilot/hooks/envfold.json",
        cursor: ".cursor/hooks.json",
      }[name] ?? "." + name + "/settings.json",
    );
  const get = (name) => parse(readFileSync(settings(name), "utf8"));
  const hook = (name, event) => {
    const command = Object.values(
      get(name)[name === "antigravity" ? "envfold" : "hooks"],
    )
      .flat()
      .flatMap((g) => g.hooks ?? [g])
      .map((h) => h.command ?? h.bash)
      .find((cmd) => cmd?.includes("hook.cjs"));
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
test("Antigravity global hook is independent of Gemini CLI, preserves existing hooks, status and errors", (t) => {
  const { home, run, get, hook, settings } = sandbox(t);
  mkdirSync(join(home, ".gemini/antigravity-ide"), { recursive: true });
  assert.deepEqual(
    run("install", "--dry-run").results.map((x) => x.client),
    ["antigravity"],
  );
  mkdirSync(join(home, ".gemini/config"));
  const original = {
    lint: {
      PostToolUse: [
        {
          matcher: "write_file",
          hooks: [{ type: "command", command: "echo keep" }],
        },
      ],
    },
  };
  writeFileSync(settings("antigravity"), JSON.stringify(original));
  run("install");
  assert.equal(run("install").results[0].status, "unchanged");
  assert.equal(get("antigravity").envfold.PostToolUse.length, 1);
  assert(!existsSync(settings("gemini")));
  const header = "Command exited with code 0.\n\n Command output:\n ";
  const evt = {
    hookEventName: "PostToolUse",
    toolCall: {
      name: "run_command",
      args: { CommandLine: "cat checkout.html" },
    },
    result: header + html,
    error: "",
  };
  const apply = (fields = {}) => hook("antigravity", { ...evt, ...fields });
  const text = apply().overwriteResult;
  assert(text.startsWith(header + "[Envfold"));
  assert.match(text, /Place order/);
  assert(tokens(text) < tokens(evt.result));
  assert.deepEqual(apply({ error: "failed" }), {});
  assert.deepEqual(
    apply({ result: evt.result.replace("code 0", "code 1") }),
    {},
  );
  assert.deepEqual(apply({ hookEventName: "PreToolUse" }), {});
  assert.deepEqual(
    apply({
      toolCall: {
        name: "run_command",
        args: { CommandLine: "ENVFOLD_RAW=1 cat checkout.html" },
      },
    }),
    {},
  );
  run("uninstall");
  assert.deepEqual(get("antigravity"), original);
});
test("Copilot, Qwen and Cursor accept matching results only and preserve metadata", (t) => {
  const { run, get, home, hook, settings } = sandbox(t);
  mkdirSync(join(home, ".cursor"));
  const cursor = {
    version: 1,
    hooks: { postToolUse: [{ command: "echo keep" }] },
  };
  writeFileSync(settings("cursor"), JSON.stringify(cursor));
  run("install", "--all");
  assert.equal(get("copilot").version, 1);
  const copilot = {
    toolName: "bash",
    toolArgs: { command: "cat checkout.html" },
    toolResult: { resultType: "success", textResultForLlm: html },
  };
  const result = hook("copilot", copilot).modifiedResult;
  assert.equal(result.resultType, "success");
  assert.match(result.textResultForLlm, /Envfold/);
  assert.deepEqual(
    hook("copilot", {
      tool_name: "bash",
      tool_result: { result_type: "success", text_result_for_llm: html },
    }).modifiedResult,
    result,
  );
  assert.deepEqual(
    hook("copilot", {
      ...copilot,
      toolResult: { ...copilot.toolResult, resultType: "failure" },
    }),
    {},
  );
  const qwen = (llmContent) =>
    hook("qwen", {
      hook_event_name: "PostToolUse",
      tool_name: "run_shell_command",
      tool_response: { llmContent },
    });
  const value = qwen(["intro", { text: html }]).hookSpecificOutput
    .updatedToolOutput.llmContent;
  assert.equal(value[0], "intro");
  assert.match(value[1].text, /Place order/);
  assert.deepEqual(qwen([html, { inlineData: {} }]), {});
  const mcp = (extra = {}, tool_name = "MCP:test") =>
    hook("cursor", {
      tool_name,
      tool_output: JSON.stringify({
        content: [{ type: "text", text: html }],
        _meta: { id: 2 },
        ...extra,
      }),
    });
  const updated = mcp().updated_mcp_tool_output;
  assert.equal(updated._meta.id, 2);
  assert.match(updated.content[0].text, /Place order/);
  for (const flags of [
    { isError: true },
    { structuredContent: {} },
    { redacted: true },
  ])
    assert.deepEqual(mcp(flags), {});
  assert.deepEqual(mcp({}, "Shell"), {});
  assert.equal(
    run("status").results.filter((x) => x.status === "configured").length,
    9,
  );
  assert.deepEqual(
    run("uninstall", "--clients", "cursor").results.map((x) => x.client),
    ["cursor"],
  );
  assert.deepEqual(get("cursor"), cursor);
  assert.equal(
    run("status").results.filter((x) => x.status === "configured").length,
    8,
  );
  run("uninstall");
  for (const name of ["qwen", "antigravity", "copilot"])
    assert(!existsSync(settings(name)));
});
test("discover CLI aliases and custom paths, stop before writing conflicting settings", (t) => {
  const { env, home, run, settings } = sandbox(t);
  env.PATH = home;
  env.COPILOT_HOME = join(home, "custom copilot");
  for (const name of ["agy", "qwen", "copilot", "cursor-agent"])
    writeFileSync(join(home, name), "");
  const found = run("install", "--dry-run").results;
  assert.deepEqual(found.map((x) => x.client).sort(), [
    "antigravity",
    "copilot",
    "cursor",
    "qwen",
  ]);
  assert.equal(
    found.find((x) => x.client === "copilot").path,
    join(env.COPILOT_HOME, "hooks/envfold.json"),
  );
  mkdirSync(join(home, ".cursor"));
  writeFileSync(settings("cursor"), '{"version":2}');
  assert.throws(() => run("install"));
  assert(!existsSync(settings("antigravity")));
});
test("wrapped shell metadata, failed outputs and truncated HTML", (t) => {
  const { run, hook } = sandbox(t);
  run("install", "--clients", "gemini");
  const apply = (llmContent) =>
    hook("gemini", {
      hook_event_name: "AfterTool",
      tool_name: "run_shell_command",
      tool_response: { llmContent },
    });
  const value = apply("Output: " + html + "\nProcess Group PGID: 423");
  assert.match(value.reason, /Output: \[Envfold/);
  assert(value.reason.endsWith("Process Group PGID: 423"));
  assert.deepEqual(apply("Output: " + html + "\nExit Code: 1"), {});
  assert.deepEqual(apply(html.slice(0, html.indexOf("</body>"))), {});
});
test("generic filter accepts unlisted clients and round-trips binary, large and small results", (t) => {
  const { env } = sandbox(t);
  const apply = (input) =>
    execFileSync(process.execPath, [cli, "filter"], {
      env,
      input,
      maxBuffer: 2 * 1024 * 1024,
    });
  assert.match(apply(html).toString(), /Place order/);
  for (const raw of [
    Buffer.from([0, 255, 127]),
    Buffer.from("hello"),
    Buffer.alloc(1024 * 1024 + 1, 65),
  ])
    assert.deepEqual(apply(raw), raw);
  env.ENVFOLD_OFF = "1";
  assert.equal(apply(html).toString(), html);
});
test("status catches drift without executing changed files and repair is idempotent", (t) => {
  const { home, run, env } = sandbox(t);
  mkdirSync(join(home, "Applications", "Codex.app"), { recursive: true });
  env.PATH = home;
  assert.deepEqual(
    run("install").results.map((x) => x.client),
    ["codex"],
  );
  const runtime = join(home, ".envfold/auto/hook.cjs");
  writeFileSync(runtime, "throw Error('do not run');");
  const status = () =>
    run("status", "--clients", "codex").results.map((x) => x.status);
  assert.deepEqual(status(), ["check installation"]);
  run("install");
  assert.deepEqual(status(), ["configured"]);
  run("uninstall");
});
test("client shells keep trust and status envelopes intact around the compact result", (t) => {
  const { run, hook } = sandbox(t);
  run("install", "--clients", "gemini,copilot,qwen,codex");
  const footer = "\n<shellId: 42 completed with exit code 0>\n";
  const copilot = (text) =>
    hook("copilot", {
      toolName: "bash",
      toolResult: { resultType: "success", textResultForLlm: text },
    });
  const result = copilot(html + footer).modifiedResult.textResultForLlm;
  assert(result.startsWith("[Envfold]"));
  assert(result.endsWith(footer));
  assert.deepEqual(copilot(html + footer.replace("code 0", "code 1")), {});
  const prefix = "<untrusted_context>\nOutput: ";
  const end = "\nProcess Group PGID: 89\n</untrusted_context>\n";
  const evt = {
    tool_name: "run_shell_command",
    tool_response: { llmContent: prefix + html + end },
  };
  const q = hook("qwen", { ...evt, hook_event_name: "PostToolUse" })
    .hookSpecificOutput.updatedToolOutput.llmContent;
  const g = hook("gemini", { ...evt, hook_event_name: "AfterTool" }).reason;
  for (const str of [q, g]) {
    assert(str.includes(prefix + "[Envfold]"));
    assert(str.endsWith(end));
    assert(str.includes('action="/orders"'));
  }
  const truncated =
    "Warning: truncated output (original token count: 2000)\n" +
    "x\n".repeat(1000);
  assert.deepEqual(
    hook("codex", {
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
      tool_response: truncated,
    }),
    {},
  );
});
test("Codex read hint is scoped, removable and respects the off switch", (t) => {
  const { home, env, run, get, settings } = sandbox(t);
  mkdirSync(join(home, "my codex"));
  const original = {
    hooks: {
      SessionStart: [
        {
          matcher: "startup",
          hooks: [{ type: "command", command: "echo keep" }],
        },
      ],
    },
  };
  writeFileSync(settings("codex"), JSON.stringify(original));
  for (let i = 0; i < 2; i++) run("install", "--clients", "codex");
  const list = get("codex").hooks.SessionStart;
  assert.equal(list.length, 2);
  const cmd = list[1].hooks[0].command;
  assert.match(
    execFileSync("/bin/sh", ["-c", cmd], { env, encoding: "utf8" }),
    /max_output_tokens/,
  );
  assert.equal(
    execFileSync("/bin/sh", ["-c", cmd], {
      env: { ...env, ENVFOLD_OFF: "1" },
      encoding: "utf8",
    }),
    "",
  );
  run("uninstall");
  assert.deepEqual(get("codex"), original);
});

test("Qwen combined output keeps its directory and every process status field", (t) => {
  const { run, hook } = sandbox(t);
  run("install", "--clients", "qwen");
  const head = "Directory: (root)\nOutput (stdout and stderr combined): ";
  const tail =
    "\nExecution Error: (none)\nExit Code: 0\nSignal: (none)\nProcess Group PGID: (none)";
  const send = (llmContent) =>
    hook("qwen", {
      tool_name: "run_shell_command",
      hook_event_name: "PostToolUse",
      tool_response: { llmContent },
    });
  const text = send(head + html + tail).hookSpecificOutput.updatedToolOutput
    .llmContent;
  assert(text.startsWith(head + "[Envfold]"));
  assert(text.endsWith(tail));
  for (const bad of [
    tail.replace("Code: 0", "Code: 1"),
    tail.replace("Signal: (none)", "Signal: KILL"),
    "",
  ])
    assert.deepEqual(send(head + html + bad), {});
});

test("Antigravity accepts only verified output for the current command and step", (t) => {
  const { home, run, hook } = sandbox(t);
  run("install", "--clients", "antigravity");
  const id = "abcd0000-0123-4567-89ab-cdef01234567";
  const dir = join(home, ".gemini", "antigravity-cli", "brain", id);
  const parent = join(dir, ".system_generated", "steps", "2");
  mkdirSync(parent, { recursive: true });
  const file = join(parent, "output.txt");
  const full =
    "Command exited with code 0.\n\nCommand output:\n" +
    "syncing data\r\n".repeat(700) +
    "WARN code=W237\r\n" +
    "flushing items\r\n".repeat(700);
  writeFileSync(file, full);
  const result =
    "The tool's output was truncated due to being too long. You can find the full output in a file at " +
    pathToFileURL(file).href +
    ".\n\nHere is a preview with the middle of the output truncated:\n" +
    full.slice(0, 3200) +
    "\n<truncated " +
    (full.length - 6400) +
    " of " +
    full.length +
    " bytes from the middle of the output>\n" +
    full.slice(-3200);
  const apply = (overrides = {}) =>
    hook("antigravity", {
      conversationId: id,
      artifactDirectoryPath: dir,
      stepIdx: "2",
      hookEventName: "PostToolUse",
      toolCall: { name: "run_command", args: {} },
      result,
      ...overrides,
    });
  const value = apply().overwriteResult;
  assert.match(value, /WARN code=W237/);
  assert.ok(!value.includes(home));
  for (const v of [
    { stepIdx: "3" },
    { conversationId: ".." },
    { artifactDirectoryPath: home },
    { result: result.replace("syncing", "hacking") },
    { result: result.replace("output.txt", "other.txt") },
    { toolCall: { name: "read_file" } },
  ])
    assert.deepEqual(apply(v), {});
  const alt = join(home, "other");
  renameSync(file, alt);
  symlinkSync(alt, file);
  assert.deepEqual(apply(), {});
});
