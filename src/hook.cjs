// Installed beside engine.cjs. No credentials, network calls or transcript reads.
"use strict";
const { appendFileSync, lstatSync } = require("node:fs");
const { join } = require("node:path");

function metric(client, before, after) {
  if (!before) return;
  try {
    const file = join(__dirname, "counts.ndjson");
    try {
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.size > 1048576) return;
    } catch (e) {
      if (e.code !== "ENOENT") return;
    }
    appendFileSync(file, JSON.stringify([client, before, after]) + "\n", {
      mode: 0o600,
    });
  } catch {}
}

// Antigravity CLI can replace a large command result with a preview.
// Derive the one permitted path from host metadata, never from tool text.
// No command replay, transcript access, or reads from the project.
function currentStep(event) {
  const {
    conversationId: id,
    artifactDirectoryPath: dir,
    stepIdx,
    result,
  } = event;
  if (
    event.toolCall?.name !== "run_command" ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
    !/^\d{1,10}$/.test(stepIdx)
  )
    return;
  const home = require("node:os").homedir();
  const parts = [".gemini", "antigravity-cli", "brain", id];
  if (dir !== join(home, ...parts)) return;
  parts.push(".system_generated", "steps", String(stepIdx));
  const file = join(home, ...parts, "output.txt");
  const header =
    "The tool's output was truncated due to being too long. You can find the full output in a file at " +
    require("node:url").pathToFileURL(file).href +
    ".\n\nHere is a preview with the middle of the output truncated:\n";
  if (!result.startsWith(header)) return;
  const chunks = result
    .slice(header.length)
    .split(
      /\n<truncated (\d+) of (\d+) bytes from the middle of the output>\n/,
    );
  const [head, gap, size, tail] = chunks;
  if (
    chunks.length !== 4 ||
    !head.startsWith("Command exited with code 0.\n") ||
    tail.length < 256 ||
    +gap < 1 ||
    +size > 1048576 ||
    Buffer.byteLength(head) + Number(gap) + Buffer.byteLength(tail) !==
      Number(size)
  )
    return;
  let parent = home;
  for (const p of parts) {
    parent = join(parent, p);
    if (!lstatSync(parent).isDirectory()) return;
  }
  const fs = require("node:fs");
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const st = fs.fstatSync(fd);
    if (
      !st.isFile() ||
      st.nlink !== 1 ||
      st.uid !== process.getuid() ||
      st.size !== Number(size)
    )
      return;
    const buf = Buffer.alloc(st.size);
    if (fs.readSync(fd, buf, 0, buf.length, 0) !== buf.length) return;
    const full = new TextDecoder("utf-8", { fatal: true }).decode(buf);
    if (full.startsWith(head) && full.endsWith(tail)) return full;
  } finally {
    fs.closeSync(fd);
  }
}

function route(client, event, record = metric) {
  if (
    !event ||
    event.error ||
    event.is_error ||
    event.isError ||
    event.tool_response?.error ||
    event.tool_response?.isError
  )
    return {};
  const tool = event.tool_name ?? event.toolName ?? event.toolCall?.name ?? "";
  const input =
    event.tool_input ?? event.toolArgs ?? event.toolCall?.args ?? {};
  if (
    /\bENVFOLD_RAW=1\b/.test(
      typeof input === "string"
        ? input
        : (input.command ?? input.CommandLine ?? ""),
    ) ||
    process.env.ENVFOLD_OFF === "1"
  )
    return {};
  let before = 0,
    after = 0;
  const compress = (value) => {
    if (
      typeof value !== "string" ||
      value.length < 512 ||
      value.length > 1024 * 1024 ||
      value.includes("\0") ||
      value.startsWith("[Envfold")
    )
      return value;
    if (
      !/^\s*(?:[\[{]|<html\b|<body\b|<!doctype\s+html)/i.test(value) &&
      !value.includes("\n")
    )
      return value;
    const next = require("./engine.cjs").shorten(value);
    if (!next) return value;
    before += next.before;
    after += next.after;
    return next.text;
  };
  const pieces = (value) =>
    Array.isArray(value)
      ? value.map((v) =>
          v?.type === "text" ? { ...v, text: compress(v.text) } : v,
        )
      : compress(value);
  // Peel client-owned envelopes only at their boundaries. Keep status,
  // untrusted-content markers and adjacent metadata byte-for-byte.
  const shellText = (value) => {
    if (typeof value !== "string" || value.length < 512) return value;
    if (client === "qwen" && value.startsWith("Directory: ")) {
      const head = value.match(
        /^Directory: [^\r\n]*\r?\nOutput \(stdout and stderr combined\): /,
      );
      const tail = value.match(
        /\r?\nExecution Error: \(none\)\r?\nExit Code: 0\r?\nSignal: \(none\)\r?\nProcess Group PGID: (?:\(none\)|\d+)\s*$/,
      );
      if (!head || !tail || tail.index <= head[0].length) return value;
      return (
        head[0] + compress(value.slice(head[0].length, tail.index)) + tail[0]
      );
    }
    if (
      /(?:^|\n)(?:Error|Signal|Background PIDs): |(?:^|\n)Exit Code: (?!0(?:\r?\n|$))|<shellId:[^>]*exit code (?!0>)/.test(
        value,
      )
    )
      return value;
    let a = 0,
      b = value.length;
    for (let i = 0; i < 4; i++) {
      const body = value.slice(a, b);
      const prefix = body.match(/^<untrusted_context>\r?\n/);
      const end = body.match(/\r?\n<\/untrusted_context>\s*$/);
      if (prefix && end) {
        a += prefix[0].length;
        b -= end[0].length;
        continue;
      }
      const head = body.match(/^Output: /);
      const tail = body.match(
        /\r?\n(?:Exit Code: 0|Process Group PGID: \d+|<shellId: [^>\r\n]+ completed with exit code 0>)[ \t\r\n]*$/,
      );
      if (!head && !tail) break;
      a += head?.[0].length ?? 0;
      b -= tail?.[0].length ?? 0;
    }
    if (b <= a) return value;
    return value.slice(0, a) + compress(value.slice(a, b)) + value.slice(b);
  };
  const output = event.tool_response;
  let response;
  if (client === "antigravity" && event.hookEventName === "PostToolUse") {
    if (
      !/^(run_command|read_file|view_file|search_web|read_url_content|call_mcp_tool|read_resource|mcp_.*)$/.test(
        tool,
      ) ||
      typeof event.result !== "string"
    )
      return {};
    const preview = event.result.startsWith("The tool's output was truncated");
    const result = preview ? currentStep(event) : event.result;
    if (!result) return {};
    // Preserve Antigravity's exit status and wrapper verbatim.
    const prefix =
      result.match(
        /^Command exited with code 0\.\r?\n\s*Command output:\r?\n[ \t]?/,
      )?.[0] ?? "";
    if (!prefix && /^Command exited with code /.test(result)) return {};
    response = {
      overwriteResult: prefix + compress(result.slice(prefix.length)),
    };
    if (preview && before) {
      const { tokens } = require("./engine.cjs");
      before = tokens(event.result);
      after = tokens(response.overwriteResult);
      if (after + 64 >= before || after > before * 0.8 || after > 1950)
        return {};
    }
  } else if (client === "copilot") {
    const result = event.toolResult ?? event.tool_result;
    if (
      (result?.resultType ?? result?.result_type) !== "success" ||
      !/^(bash|shell|view|web_fetch|web_search|mcp__.*)$/.test(tool) ||
      !["postToolUse", "PostToolUse"].includes(
        event.hook_event_name ?? event.hookEventName ?? "postToolUse",
      )
    )
      return {};
    response = {
      modifiedResult: {
        resultType: "success",
        textResultForLlm: shellText(
          result.textResultForLlm ?? result.text_result_for_llm,
        ),
      },
    };
  } else if (client === "qwen" && event.hook_event_name === "PostToolUse") {
    if (
      !/^(run_shell_command|shell|read_file|web_fetch|web_search|mcp__.*)$/.test(
        tool,
      )
    )
      return {};
    const value = output?.llmContent;
    if (
      Array.isArray(value) &&
      !value.every(
        (v) =>
          typeof v === "string" ||
          (typeof v?.text === "string" && Object.keys(v).length === 1),
      )
    )
      return {};
    const llmContent = Array.isArray(value)
      ? value.map((v) =>
          typeof v === "string" ? shellText(v) : { text: shellText(v.text) },
        )
      : shellText(value);
    response = {
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        updatedToolOutput: { llmContent },
      },
    };
  } else if (
    client === "cursor" &&
    tool.startsWith("MCP:") &&
    (event.hook_event_name ?? "postToolUse") === "postToolUse"
  ) {
    const result =
      typeof event.tool_output === "string"
        ? JSON.parse(event.tool_output)
        : event.tool_output;
    if (
      result?.redacted ||
      result?.error ||
      result?.isError ||
      result?.structuredContent ||
      !Array.isArray(result?.content) ||
      !result.content.every(
        (v) => v?.type === "text" && typeof v.text === "string",
      )
    )
      return {};
    response = {
      updated_mcp_tool_output: { ...result, content: pieces(result.content) },
    };
  } else if (client === "claude" && event.hook_event_name === "PostToolUse") {
    let updated;
    if (
      tool === "Bash" &&
      output &&
      !output.interrupted &&
      !output.isImage &&
      !output.stderr
    ) {
      updated = { ...output, stdout: compress(output.stdout) };
    } else if (
      tool.startsWith("mcp__") &&
      output?.content &&
      !output.structuredContent
    ) {
      updated = { ...output, content: pieces(output.content) };
    } else if (
      tool.startsWith("mcp__") &&
      (Array.isArray(output) || typeof output === "string")
    ) {
      updated = pieces(output);
    } else if (tool === "WebFetch" && output?.result) {
      updated = { ...output, result: compress(output.result) };
    }
    response = {
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        updatedToolOutput: updated,
      },
    };
  } else if (
    client === "codex" &&
    event.hook_event_name === "PostToolUse" &&
    tool === "Bash"
  ) {
    // Never intercept pre-execution, permissions or tool inputs.
    if (
      event.code_mode ||
      event.tool_input?.code_mode ||
      output?.stderr ||
      output?.exit_code ||
      output?.exitCode
    )
      return {};
    const value =
      typeof output === "string" ? output : (output?.stdout ?? output?.output);
    const text = shellText(value);
    response = {
      decision: "block",
      reason:
        "Command output (compact):\n" + text?.replace?.(/^\[Envfold\]\n/, ""),
    };
  } else if (client === "gemini" && event.hook_event_name === "AfterTool") {
    const text = shellText(output?.llmContent);
    response = {
      decision: "deny",
      reason: "Tool completed. " + text,
    };
  } else if (client === "opencode" || client === "pi") {
    response = { content: pieces(event.content) };
  }
  if (!before) return {};
  record(client, before, after);
  return response;
}
function safeRoute(...args) {
  try {
    return route(...args);
  } catch {
    return {};
  }
}
module.exports = safeRoute;
if (require.main === module) {
  const chunks = [];
  let bytes = 0;
  process.stdin.on("data", (chunk) => {
    bytes += chunk.length;
    if (bytes <= 2 * 1024 * 1024) chunks.push(chunk);
  });
  process.stdin.on("end", () => {
    try {
      if (bytes > 2 * 1024 * 1024) throw Error();
      const event = JSON.parse(Buffer.concat(chunks));
      process.stdout.write(
        JSON.stringify(safeRoute(process.argv[2], event)) + "\n",
      );
    } catch {
      process.stdout.write("{}\n");
    }
  });
}
