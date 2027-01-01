import { homedir } from "node:os";
import { join, dirname, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import {
  readFileSync,
  existsSync,
  lstatSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  unlinkSync,
  rmdirSync,
} from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
import {
  parse,
  modify,
  applyEdits,
  parseTree,
  findNodeAtLocation,
  createScanner,
  SyntaxKind,
} from "jsonc-parser";

const version = "0.4.0";
const read = (file) => readFileSync(file, "utf8");
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
const events = {
  codex: ["PostToolUse", "^Bash$"],
  claude: ["PostToolUse", "^(Bash|WebFetch|mcp__.*)$"],
  gemini: [
    "AfterTool",
    "^(run_shell_command|web_fetch|web_search|google_web_search|.*__.*)$",
  ],
};
const clients = [...Object.keys(events), "opencode", "pi"];
function decode(text) {
  const errors = [];
  const doc = parse(text, errors, { allowTrailingComma: true });
  if (errors.length || !doc || typeof doc !== "object" || Array.isArray(doc))
    throw Error("Invalid settings JSON. Original left untouched.");
  return doc;
}
function edit(raw, path, value) {
  return applyEdits(
    raw,
    modify(raw, path, value, {
      formattingOptions: {
        insertSpaces: true,
        tabSize: 2,
        eol: raw.includes("\r\n") ? "\r\n" : "\n",
      },
    }),
  );
}
// Remove the exact array member and a separator. Keep neighboring comments,
// even when an editor has minified the surrounding settings since installation.
function removeMember(raw, event, index) {
  const list = findNodeAtLocation(
    parseTree(raw, [], { allowTrailingComma: true }),
    ["hooks", event],
  );
  const node = list.children[index];
  const end = node.offset + node.length;
  const scanner = createScanner(raw, true);
  const edits = [{ offset: node.offset, length: node.length, content: "" }];
  scanner.setPosition(end);
  if (scanner.scan() === SyntaxKind.CommaToken) {
    edits.push({ offset: scanner.getTokenOffset(), length: 1, content: "" });
  } else if (index > 0) {
    const prev = list.children[index - 1];
    scanner.setPosition(prev.offset + prev.length);
    if (scanner.scan() !== SyntaxKind.CommaToken)
      throw Error("Invalid hook separator");
    edits.unshift({ offset: scanner.getTokenOffset(), length: 1, content: "" });
  }
  return applyEdits(raw, edits);
}
function candidate(client, root, env) {
  const home = homedir();
  const dirs = {
    codex: env.CODEX_HOME || join(home, ".codex"),
    claude: env.CLAUDE_CONFIG_DIR || join(home, ".claude"),
    gemini: join(home, ".gemini"),
    opencode: join(env.XDG_CONFIG_HOME || join(home, ".config"), "opencode"),
    pi: env.PI_CODING_AGENT_DIR || join(home, ".pi", "agent"),
  };
  const dir = dirs[client];
  if (!isAbsolute(dir))
    throw Error("Client config directories must be absolute");
  const path = join(
    dir,
    {
      codex: "hooks.json",
      opencode: "plugins/envfold.js",
      pi: "extensions/envfold.js",
    }[client] ?? "settings.json",
  );
  const detected =
    (env.PATH ?? "").split(":").some((d) => d && existsSync(join(d, client))) ||
    existsSync(path) ||
    existsSync(
      join(dir, client === "codex" ? "config.toml" : "settings.json"),
    ) ||
    (["pi", "opencode"].includes(client) && existsSync(dir));
  const hook = join(root, "hook.cjs");
  if (events[client]) {
    const [event, matcher] = events[client];
    const command = [quote(process.execPath), quote(hook), client].join(" ");
    const entry = {
      matcher,
      hooks: [
        {
          type: "command",
          command,
          timeout: client === "gemini" ? 5000 : 5,
          ...(client === "gemini" ? { name: "envfold" } : {}),
        },
      ],
    };
    return { path, detected, event, entry };
  }
  const header =
    "// Managed by Envfold " +
    version +
    "\nimport route from " +
    JSON.stringify(pathToFileURL(hook).href) +
    ";\n";
  const entry =
    client === "opencode"
      ? header +
        `export const Envfold = async () => ({
  'tool.execute.after': async (input, output) => {
    if (!['bash','webfetch','websearch'].includes(input.tool)) return;
    const next = route('opencode', {content: output.output});
    if (next.content !== undefined) output.output = next.content;
  }
});\n`
      : header +
        `export default function envfold(pi) {
  pi.on('tool_result', async (event) => {
    if (event.isError || event.toolName !== 'bash') return;
    const result = route('pi', {content: event.content});
    if (result.content) return result;
  });
}\n`;
  return { path, detected, entry };
}
function regular(file) {
  try {
    const stat = lstatSync(file);
    if (!stat.isFile()) throw Error("Expected a regular file: " + file);
    return { text: read(file), mode: stat.mode & 0o777 };
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
function replace(file, text, mode) {
  if (text === null) {
    if (existsSync(file)) unlinkSync(file);
    return;
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + ".envfold-" + randomUUID();
  try {
    writeFileSync(tmp, text, { flag: "wx", mode: mode ?? 0o600 });
    renameSync(tmp, file);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}
function planJSON(raw, event, entry, previous, remove) {
  const doc = decode(raw);
  if (
    !remove &&
    (doc.disableAllHooks === true || doc.allowManagedHooksOnly === true)
  )
    throw Error("Hooks disabled by client policy");
  const hooks = doc.hooks;
  if (
    hooks !== undefined &&
    (!hooks || typeof hooks !== "object" || Array.isArray(hooks))
  )
    throw Error("Unexpected hooks layout");
  const group = hooks?.[event] ?? [];
  if (!Array.isArray(group)) throw Error("Unexpected hook list");
  const index = group.findIndex((e) => equal(e, previous?.entry ?? entry));
  if (previous && index < 0)
    throw Error(
      "Managed hook missing or edited. Inspect settings before continuing.",
    );
  let result = raw;
  if (remove) {
    if (index < 0) return raw;
    if (group.length === 1 && previous.createdEvent) {
      const removeParent =
        previous.createdHooks && Object.keys(hooks).length === 1;
      result = edit(
        raw,
        removeParent ? ["hooks"] : ["hooks", event],
        undefined,
      );
    } else result = removeMember(raw, event, index);
  } else if (index === -1) {
    if (
      group.some((g) =>
        g?.hooks?.some?.((h) => String(h.command).includes("/.envfold/auto/")),
      )
    )
      throw Error("Unmanaged Envfold hook already present");
    result = edit(raw, ["hooks", event, -1], entry);
  } else if (!equal(group[index], entry))
    result = edit(raw, ["hooks", event, index], entry);
  const check = decode(result);
  const beforeList = group.filter((_, i) => i !== index);
  const afterList = (check.hooks?.[event] ?? []).filter(
    (e) => remove || !equal(e, entry),
  );
  if (!equal(beforeList, afterList))
    throw Error("An unrelated hook would change. No changes saved.");
  if (!remove && !check.hooks?.[event]?.some((e) => equal(e, entry)))
    throw Error("Hook verification failed");
  return result;
}
function stats(root) {
  const totals = {};
  const log = regular(join(root, "counts.ndjson"))?.text ?? "";
  for (const line of log.split("\n")) {
    if (!line) continue;
    try {
      const [name, a, b] = JSON.parse(line);
      if (
        !clients.includes(name) ||
        !Number.isInteger(a) ||
        !Number.isInteger(b)
      )
        continue;
      const t = (totals[name] ??= { rewrites: 0, input: 0, output: 0 });
      t.rewrites++;
      t.input += a;
      t.output += b;
    } catch {}
  }
  return totals;
}
export function integrate(
  action,
  { all = false, "dry-run": dry = false, clients: requested } = {},
) {
  if (process.platform === "win32")
    throw Error("Automatic setup currently targets macOS and Linux");
  if (requested && requested.split(",").some((name) => !clients.includes(name)))
    throw Error("Choose " + clients.join(","));
  const root = join(homedir(), ".envfold", "auto");
  const manifest = join(root, "install.json");
  for (const dir of [dirname(root), root])
    if (existsSync(dir) && !lstatSync(dir).isDirectory())
      throw Error("Expected directory: " + dir);
  const saved = regular(manifest);
  const state = saved ? decode(saved.text) : { version, clients: {} };
  if (!saved && existsSync(root))
    throw Error("Unmanaged Envfold directory. Inspect " + root);
  const changes = [],
    results = [];
  function queue(file, before, text) {
    if ((before?.text ?? null) !== text) changes.push({ file, before, text });
  }
  const report = action === "status";
  const remove = action === "uninstall";
  const counts = report ? stats(root) : {};
  for (const client of clients) {
    const current = candidate(client, root, process.env);
    const prev = state.clients[client];
    const selected = requested
      ? requested.split(",").includes(client)
      : all || current.detected;
    if (remove && !prev) continue;
    if (!remove && !report && !selected) continue;
    if (!prev && report) {
      results.push({
        client,
        status: current.detected ? "available" : "not detected",
      });
      continue;
    }
    if (prev && current.path !== prev.path)
      throw Error(
        "Config path changed for " +
          client +
          ". Restore the original environment first.",
      );
    const { path, event, entry } = current;
    const before = regular(path);
    if (report) {
      const present = event
        ? decode(before?.text ?? "{}").hooks?.[event]?.some((e) =>
            equal(e, prev.entry),
          )
        : before?.text === prev.entry;
      results.push({
        client,
        status:
          present &&
          existsSync(join(root, "hook.cjs")) &&
          existsSync(join(root, "engine.cjs"))
            ? "configured"
            : "check installation",
        counts: counts[client] ?? { rewrites: 0 },
      });
      continue;
    }
    let text;
    const info = prev ?? { path, created: !before };
    if (event) {
      const raw = before?.text ?? "{}\n";
      const doc = decode(raw);
      if (!prev) {
        info.createdHooks = doc.hooks === undefined;
        info.createdEvent = doc.hooks?.[event] === undefined;
      }
      text = planJSON(raw, event, entry, prev, remove);
      if (remove && info.created && /^\s*\{\s*\}\s*$/.test(text)) text = null;
    } else {
      if (before && before.text !== prev?.entry)
        throw Error("Plugin already exists or changed: " + path);
      text = remove ? null : entry;
    }
    queue(path, before, text);
    if (remove) delete state.clients[client];
    else state.clients[client] = { ...info, entry };
    results.push({
      client,
      path,
      status: remove
        ? "remove"
        : before?.text === text
          ? "unchanged"
          : "configure",
    });
  }
  if (report || !results.length) return { action, results };
  const runtime = ["engine.cjs", "hook.cjs"];
  const cleanup = remove && Object.keys(state.clients).length === 0;
  state.version = version;
  if (!remove) {
    for (const name of runtime) {
      const file = join(root, name);
      const text = read(
        new URL(
          name === "engine.cjs" ? "../runtime/engine.cjs" : "./hook.cjs",
          import.meta.url,
        ),
      );
      const before = regular(file);
      if (before?.text !== text) changes.unshift({ file, before, text });
    }
  }
  if (cleanup) {
    for (const name of [...runtime, "counts.ndjson"])
      queue(join(root, name), regular(join(root, name)), null);
  }
  queue(
    manifest,
    saved,
    cleanup ? null : JSON.stringify(state, null, 2) + "\n",
  );
  if (!dry) {
    const applied = [];
    try {
      for (const c of changes) {
        if (regular(c.file)?.text !== c.before?.text)
          throw Error("File changed during setup: " + c.file);
        replace(c.file, c.text, c.before?.mode);
        applied.push(c);
      }
    } catch (e) {
      for (const c of applied.reverse())
        replace(c.file, c.before?.text ?? null, c.before?.mode);
      throw e;
    }
    if (cleanup) {
      try {
        rmdirSync(root);
      } catch {}
    }
  }
  return { action, dryRun: dry, results };
}
