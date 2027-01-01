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

function route(client, event, record = metric) {
  if (
    !event ||
    event.is_error ||
    event.isError ||
    event.tool_response?.error ||
    event.tool_response?.isError
  )
    return {};
  const tool = event.tool_name ?? "";
  const input = event.tool_input ?? {};
  if (
    /\bENVFOLD_RAW=1\b/.test(input.command ?? "") ||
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
  const output = event.tool_response;
  let response;
  if (client === "claude" && event.hook_event_name === "PostToolUse") {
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
    const text = compress(value);
    response = {
      decision: "block",
      reason:
        "Completed command. Original output replaced by a compact view.\n" +
        text,
    };
  } else if (client === "gemini" && event.hook_event_name === "AfterTool") {
    const text = compress(output?.llmContent);
    response = {
      decision: "deny",
      reason:
        "Completed tool. Original output replaced by a compact view.\n" + text,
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
