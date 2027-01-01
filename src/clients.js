// Local clients. Keep detection, installation and user-visible lists in sync.
export const registry = {
  codex: {
    label: "Codex",
    file: "hooks.json",
    hints: ["config.toml"],
    apps: ["Codex"],
    event: "PostToolUse",
    matcher: "^Bash$",
  },
  claude: {
    label: "Claude Code",
    hints: ["projects", "settings.local.json"],
    event: "PostToolUse",
    matcher: "^(Bash|WebFetch|mcp__.*)$",
  },
  gemini: {
    label: "Gemini CLI",
    event: "AfterTool",
    matcher:
      "^(run_shell_command|web_fetch|web_search|google_web_search|.*__.*)$",
  },
  antigravity: {
    label: "Antigravity",
    dir: ".gemini",
    file: "config/hooks.json",
    aliases: ["agy"],
    hints: ["antigravity", "antigravity-cli", "antigravity-ide"],
    apps: ["Antigravity", "Antigravity IDE"],
    group: "envfold",
    event: "PostToolUse",
    matcher:
      "^(run_command|read_file|view_file|search_web|read_url_content|call_mcp_tool|read_resource|mcp_.*)$",
  },
  copilot: {
    label: "GitHub Copilot CLI",
    file: "hooks/envfold.json",
    hints: ["config.json", "settings.json"],
    event: "postToolUse",
    versioned: true,
    matcher: "^(bash|shell|view|web_fetch|web_search|mcp__.*)$",
  },
  qwen: {
    label: "Qwen Code",
    event: "PostToolUse",
    matcher:
      "^(run_shell_command|shell|read_file|web_fetch|web_search|mcp__.*)$",
  },
  cursor: {
    label: "Cursor (MCP)",
    file: "hooks.json",
    aliases: ["cursor-agent"],
    hints: ["mcp.json", "extensions", "cli-config.json"],
    apps: ["Cursor"],
    event: "postToolUse",
    versioned: true,
    matcher: "^MCP:.*",
  },
  opencode: { label: "OpenCode", file: "plugins/envfold.js", hints: ["."] },
  pi: { label: "Pi", file: "extensions/envfold.js", hints: ["."] },
};
export const clients = Object.keys(registry);
