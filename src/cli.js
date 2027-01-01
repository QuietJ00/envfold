#!/usr/bin/env node
import { clients } from "./clients.js";
import pkg from "../package.json" with { type: "json" };
import { parseArgs } from "node:util";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { createObserver, observe, fold, diff } from "./index.js";
const string = { type: "string" },
  flag = { type: "boolean" };
async function main() {
  const { positionals, values: v } = parseArgs({
    allowPositionals: true,
    options: {
      type: string,
      goal: string,
      budget: string,
      adapter: string,
      source: string,
      port: string,
      render: flag,
      auto: flag,
      all: flag,
      clients: string,
      provider: string,
      endpoint: string,
      upstream: string,
      field: { type: "string", multiple: true },
      model: string,
      "dry-run": flag,
      json: flag,
      stats: flag,
      help: { ...flag, short: "h" },
      version: flag,
    },
  });
  const [command, ...rest] = positionals;
  if (v.version) return console.log(pkg.version);
  if (v.help || (!command && process.stdin.isTTY))
    return console.log(`Envfold · local context for agents
  envfold install [--all | --clients ${clients.join(",")}] [--dry-run]
  envfold status | uninstall
  envfold <file|directory|URL|-> [--render] [--json] [--stats]
  envfold ask "task" --source <target> --model <id> [--endpoint URL | --provider name-or-module] [--dry-run]
  envfold proxy --upstream <origin> [--port 4318] [--field events.*.output]
  envfold filter              Compact one tool result from stdin, pass other bytes through
  envfold optimize [--field events.*.output]   JSON request on stdin → optimized JSON
  Built-in providers: openai, gemini, anthropic, ollama, chat. Custom: ./provider.mjs
  envfold auto [target]       Discover and interpret current workspace or target
  envfold watch [target]      Emit snapshots and changes automatically
  envfold diff <before> <after>
  envfold stream              NDJSON stdin → initial context then deltas
  envfold mcp [--auto] [--source <fixed target>] [--adapter ./trusted.mjs]
  envfold studio [--port 4317]

  --type auto|html|openapi|json|text|source   --goal "query"  --budget 2048
  --adapter sqlite|ocr|pdf|desktop   Schema or macOS on-device readers
  --adapter ./trusted.mjs   Run a local ES module's default function on the target
  --render                  Use installed Chrome for a trusted URL`);
  if (["install", "status", "uninstall"].includes(command)) {
    if (rest.length || (v.all && v.clients))
      throw Error("Use --all or --clients, not both");
    const { integrate } = await import("./install.js");
    const report = integrate(command, v);
    if (v.json) return console.log(JSON.stringify(report, null, 2));
    console.log("Envfold · " + command + (report.dryRun ? " · preview" : ""));
    for (const { client, status, path, counts } of report.results)
      console.log(
        client +
          " · " +
          status +
          (path ? " · " + path : "") +
          (counts
            ? " · " +
              counts.rewrites +
              " compact results · " +
              ((counts.input ?? 0) - (counts.output ?? 0)) +
              " estimated tokens saved"
            : ""),
      );
    if (!report.results.length)
      console.log(
        command === "install"
          ? "No supported clients detected. Use --all to prepare future installs."
          : "Nothing installed.",
      );
    if (command === "install" && report.results.length)
      console.log(
        "Restart the selected clients. Review new hooks if prompted. In Codex review Envfold once via Settings > Hooks or /hooks.",
      );
    return;
  }
  if (command === "filter") {
    if (rest.length) throw Error("filter reads one tool result from stdin");
    const { filter } = await import("./filter.js");
    return filter(process.stdin, process.stdout);
  }
  if (command === "studio") {
    const html = await readFile(new URL("../docs/index.html", import.meta.url));
    const server = createServer((req, res) => {
      if (!["/", "/index.html"].includes(req.url)) {
        res.writeHead(404);
        return res.end();
      }
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(html);
    });
    return server.listen(Number(v.port ?? 4317), "127.0.0.1", () =>
      console.log("Envfold → http://127.0.0.1:" + server.address().port),
    );
  }
  if (command === "mcp") {
    if (v.source === "-") throw Error("stdin is reserved for MCP");
    return (await import("./mcp.js")).serve(v);
  }
  const options = {
    ...v,
    budget: v.budget === undefined ? undefined : Number(v.budget),
  };
  if (command === "proxy" || command === "optimize") {
    if (rest.length) throw Error("Unexpected argument");
    const config = {
      budget: options.budget,
      goal: v.goal,
      fields: v.field,
      onReport: v.stats ? (r) => console.error(JSON.stringify(r)) : undefined,
    };
    if (command === "proxy") {
      const { startProxy } = await import("./proxy.js");
      const server = startProxy({
        ...config,
        upstream: v.upstream,
        port: v.port,
      });
      server.on("listening", () =>
        console.error(
          "Envfold proxy → http://127.0.0.1:" + server.address().port,
        ),
      );
      server.on("error", (e) => {
        console.error(e.message);
        process.exitCode = 1;
      });
      return;
    }
    const { optimizeRequest } = await import("./agent.js");
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 16 * 1024 * 1024) throw Error("Request exceeds 16 MiB");
      chunks.push(chunk);
    }
    let data;
    try {
      data = JSON.parse(Buffer.concat(chunks));
    } catch {
      throw Error("Expected one JSON request");
    }
    if (!data || typeof data !== "object" || (Array.isArray(data) && !v.field))
      throw Error("Expected a JSON object or array with --field");
    return console.log(JSON.stringify(optimizeRequest(data, config)));
  }
  if (command === "ask") {
    const { ask } = await import("./ask.js");
    const response = await ask(rest.join(" "), options);
    if (v.stats)
      console.error(
        JSON.stringify({ context: response.stats, usage: response.usage }),
      );
    return console.log(
      v.json || v["dry-run"]
        ? JSON.stringify(response, null, 2)
        : response.answer,
    );
  }
  function output(next, prev) {
    const result = prev ? diff(prev, next) : next;
    if (v.stats) console.error(JSON.stringify(next.stats));
    if (command === "stream" || command === "watch")
      console.log(
        JSON.stringify(
          v.json
            ? result
            : {
                kind: result.schema,
                compact: result.compact,
                partial:
                  result.partial ??
                  !!(
                    next.stats.omitted ||
                    next.stats.clipped ||
                    next.stats.discovery?.incomplete ||
                    next.stats.discovery?.unavailable
                  ),
                discovery: next.stats.discovery,
              },
        ),
      );
    else {
      if (
        !v.json &&
        (result.partial ||
          next.stats.omitted ||
          next.stats.clipped ||
          next.stats.discovery?.incomplete ||
          next.stats.discovery?.unavailable)
      )
        console.error("Partial context. See --stats for omissions.");
      console.log(v.json ? JSON.stringify(result, null, 2) : result.compact);
    }
  }
  if (command === "auto" || command === "watch") {
    if (rest.length > 1) throw Error("Expected a single target");
    const target = rest[0] ?? ".";
    const scan = createObserver();
    let previous;
    do {
      let next;
      try {
        next = await scan(target, options);
      } catch (error) {
        if (!previous || command !== "watch") throw error;
        console.error(
          "envfold: scan failed, retrying in two seconds:",
          error.message,
        );
        await new Promise((resolve) => setTimeout(resolve, 2000));
        continue;
      }
      if (
        !previous ||
        JSON.stringify(next.elements) !== JSON.stringify(previous.elements) ||
        JSON.stringify(next.stats.discovery) !==
          JSON.stringify(previous.stats.discovery)
      )
        output(next, previous);
      if (command === "auto" || target === "-") return;
      previous = next;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    } while (true);
  }
  if (command === "stream") {
    let prev;
    for await (const line of createInterface({
      input: process.stdin,
      crlfDelay: Infinity,
    })) {
      if (!line.trim()) continue;
      const next = fold(line, options);
      output(next, prev);
      prev = next;
    }
    return;
  }
  if (command === "diff") {
    if (rest.length !== 2) throw Error("Supply two targets");
    const before = await observe(rest[0], options);
    return output(await observe(rest[1], options), before);
  }
  if (rest.length) throw Error("Expected one target. See --help");
  output(await observe(command ?? "-", options));
}
main().catch((err) => {
  console.error("envfold:", err.message);
  process.exitCode = 1;
});
