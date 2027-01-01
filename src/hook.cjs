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
  const shellText = (value) => {
    if (typeof value !== "string" || !value.startsWith("Output: "))
      return compress(value);
    if (
      /\n(?:Error|Signal|Background PIDs): |\nExit Code: (?!0(?:\n|$))/.test(
        value,
      )
    )
      return value;
    const suffix =
      value.match(/(?:\nExit Code: 0)?(?:\nProcess Group PGID: \d+)?$/)?.[0] ??
      "";
    return (
      "Output: " +
      compress(value.slice(8, value.length - suffix.length)) +
      suffix
    );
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
    // Preserve Antigravity's exit status and wrapper verbatim.
    const prefix =
      event.result.match(
        /^Command exited with code 0\.\r?\n\s*Command output:\r?\n[ \t]?/,
      )?.[0] ?? "";
    if (!prefix && /^Command exited with code /.test(event.result)) return {};
    response = {
      overwriteResult: prefix + compress(event.result.slice(prefix.length)),
    };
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
        textResultForLlm: compress(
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
    const text = compress(value);
    response = {
      decision: "block",
      reason:
        "Completed command. Original output replaced by a compact view.\n" +
        text,
    };
  } else if (client === "gemini" && event.hook_event_name === "AfterTool") {
    const text = shellText(output?.llmContent);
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
