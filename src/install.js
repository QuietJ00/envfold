import { homedir, userInfo } from "node:os";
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

import { registry, clients } from "./clients.js";
import pkg from "../package.json" with { type: "json" };
const { version } = pkg;
const read = (file) =>
  readFileSync(file, String(file).endsWith("/ranks.bin") ? null : "utf8");
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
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
function removeMember(raw, key, event, index) {
  const list = findNodeAtLocation(
    parseTree(raw, [], { allowTrailingComma: true }),
    [key, event],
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
  const spec = registry[client];
  const custom = {
    codex: env.CODEX_HOME,
    claude: env.CLAUDE_CONFIG_DIR,
    copilot: env.COPILOT_HOME,
    opencode: join(env.XDG_CONFIG_HOME || join(home, ".config"), "opencode"),
    pi: env.PI_CODING_AGENT_DIR || join(home, ".pi", "agent"),
  }[client];
  const dir = custom || join(home, spec.dir ?? "." + client);
  if (!isAbsolute(dir))
    throw Error("Client config directories must be absolute");
  const path = join(dir, spec.file ?? "settings.json");
  const binaries = [client, ...(spec.aliases ?? [])];
  const detected =
    existsSync(path) ||
    spec.hints?.some((file) => existsSync(join(dir, file))) ||
    (env.PATH ?? "")
      .split(":")
      .some(
        (d) =>
          isAbsolute(d) && binaries.some((name) => existsSync(join(d, name))),
      ) ||
    (spec.apps ?? []).some(
      (name) =>
        existsSync(join(home, "Applications", name + ".app")) ||
        (process.platform === "darwin" &&
          home === userInfo().homedir &&
          existsSync(join("/Applications", name + ".app"))),
    );
  const hook = join(root, "hook.cjs");
  if (spec.event) {
    const { event, matcher } = spec;
    const command = [quote(process.execPath), quote(hook), client].join(" ");
    const handler = {
      type: "command",
      command,
      timeout: client === "gemini" ? 5000 : 5,
      ...(client === "gemini" ? { name: "envfold" } : {}),
    };
    const entry =
      client === "cursor"
        ? { matcher, command, timeout: 5 }
        : client === "copilot"
          ? { matcher, type: "command", bash: command, timeoutSec: 5 }
          : { matcher, hooks: [handler] };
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
// Codex can discard the middle of a file before PostToolUse. Ask the
// model to leave headroom only for full-file reads, without modifying a
// command, granting permission, or reading the source a second time.
const readHint = {
  matcher: "^(startup|resume|compact)$",
  hooks: [
    {
      type: "command",
      timeout: 2,
      command: `if [ "$ENVFOLD_OFF" != 1 ]; then printf '%s' 'For full-file shell reads, set max_output_tokens to 8192 to avoid truncation before Envfold compaction.'; fi`,
    },
  ],
};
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
function planJSON(raw, event, entry, previous, remove, key, versioned) {
  const doc = decode(raw);
  if (
    !remove &&
    (doc.disableAllHooks === true || doc.allowManagedHooksOnly === true)
  )
    throw Error("Hooks disabled by client policy");
  if (versioned && doc.version !== undefined && doc.version !== 1)
    throw Error("Unsupported hook file version. Original left untouched.");
  const hooks = doc[key];
  if (key === "envfold" && hooks !== undefined && !previous)
    throw Error(
      "Existing Antigravity group named envfold. Original left untouched.",
    );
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
      result = edit(raw, removeParent ? [key] : [key, event], undefined);
    } else result = removeMember(raw, key, event, index);
  } else if (index === -1) {
    if (
      group.some((g) =>
        [g, ...(g?.hooks ?? [])].some((h) =>
          String(h?.command ?? h?.bash).includes("/.envfold/auto/"),
        ),
      )
    )
      throw Error("Unmanaged Envfold hook already present");
    result = edit(raw, [key, event, -1], entry);
  } else if (!equal(group[index], entry))
    result = edit(raw, [key, event, index], entry);
  if (versioned) {
    if (!remove && doc.version === undefined)
      result = edit(result, ["version"], 1);
    if (
      remove &&
      previous.createdVersion &&
      !Object.keys(decode(result).hooks ?? {}).length
    )
      result = edit(result, ["version"], undefined);
  }
  const check = decode(result);
  const beforeList = group.filter((_, i) => i !== index);
  const afterList = (check[key]?.[event] ?? []).filter(
    (e) => remove || !equal(e, entry),
  );
  if (!equal(beforeList, afterList))
    throw Error("An unrelated hook would change. No changes saved.");
  if (!remove && !check[key]?.[event]?.some((e) => equal(e, entry)))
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
  const runtime = ["ranks.bin", "engine.cjs", "hook.cjs"];
  const bundled = (name) =>
    read(
      new URL(
        name === "hook.cjs" ? "./hook.cjs" : "../runtime/" + name,
        import.meta.url,
      ),
    );
  const currentRuntime =
    report &&
    runtime.every((name) =>
      equal(regular(join(root, name))?.text, bundled(name)),
    );
  for (const client of clients) {
    const current = candidate(client, root, process.env);
    const prev = state.clients[client];
    const selected = requested
      ? requested.split(",").includes(client)
      : all || current.detected;
    if (requested && !selected) continue;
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
    const { group: key = "hooks", versioned } = registry[client];
    const before = regular(path);
    if (report) {
      const hintPresent =
        client !== "codex" ||
        (equal(prev.hint?.entry, readHint) &&
          decode(before?.text ?? "{}").hooks?.SessionStart?.some((item) =>
            equal(item, readHint),
          ));
      const present = event
        ? decode(before?.text ?? "{}")[key]?.[event]?.some((e) =>
            equal(e, prev.entry),
          )
        : before?.text === prev.entry;
      results.push({
        client,
        status:
          hintPresent && present && currentRuntime && equal(entry, prev.entry)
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
        if (versioned) info.createdVersion = doc.version === undefined;
        info.createdHooks = doc[key] === undefined;
        info.createdEvent = doc[key]?.[event] === undefined;
      }
      text = raw;
      if (client === "codex" && remove && prev.hint) {
        text = planJSON(
          text,
          "SessionStart",
          readHint,
          prev.hint,
          true,
          key,
          false,
        );
      }
      text = planJSON(text, event, entry, prev, remove, key, versioned);
      if (client === "codex" && !remove) {
        text = planJSON(
          text,
          "SessionStart",
          readHint,
          prev?.hint,
          false,
          key,
          false,
        );
        info.hint = {
          createdHooks: false,
          createdEvent:
            prev?.hint?.createdEvent ?? doc.hooks?.SessionStart === undefined,
          entry: readHint,
        };
      }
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
  const cleanup = remove && Object.keys(state.clients).length === 0;
  state.version = version;
  if (!remove) {
    for (const name of runtime) {
      const file = join(root, name);
      const text = bundled(name);
      const before = regular(file);
      if (!equal(before?.text, text)) changes.unshift({ file, before, text });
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
        if (!equal(regular(c.file)?.text, c.before?.text))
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
