import http from "node:http";
import https from "node:https";
import { pipeline } from "node:stream";
import { optimizeRequest } from "./agent.js";

const drop = new Set([
  "host",
  "connection",
  "transfer-encoding",
  "proxy-authorization",
  "proxy-authenticate",
  "upgrade",
  "keep-alive",
  "trailer",
  "te",
  "content-length",
]);
function headers(input) {
  const excluded = new Set([
    ...drop,
    ...(input.connection ?? "")
      .toLowerCase()
      .split(",")
      .map((s) => s.trim()),
  ]);
  return Object.fromEntries(
    Object.entries(input).filter(([key]) => !excluded.has(key)),
  );
}
export function destination(upstream) {
  if (!upstream) throw Error("Supply an upstream URL");
  const url = new URL(upstream);
  if (url.username || url.password || url.hash || url.search)
    throw Error("Use a URL without credentials, query or fragment");
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:"))
    throw Error("Use HTTPS or a loopback HTTP endpoint");
  return url;
}

// Bind to loopback and relay to exactly one operator-selected origin.
// Only request bodies are buffered. Stream responses byte-for-byte.
export function startProxy({ upstream, port = 4318, ...options }) {
  const url = destination(upstream);
  if (url.pathname !== "/")
    throw Error(
      "Use the upstream origin only. Keep the API path in the client.",
    );
  const transport = url.protocol === "https:" ? https : http;
  const server = http.createServer(async (req, res) => {
    const fail = (code, message) => {
      if (res.headersSent) return res.destroy();
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: message }));
    };
    if (
      req.headers.origin ||
      !/^127\.0\.0\.1:\d+$/.test(req.headers.host ?? "")
    )
      return fail(403, "Local API clients only");
    if (
      !req.url.startsWith("/") ||
      req.url.startsWith("//") ||
      req.url.includes("\\")
    )
      return fail(400, "Invalid request path");
    if (!["GET", "POST"].includes(req.method))
      return fail(405, "Use GET or JSON POST");
    let body;
    if (req.method === "POST") {
      if (
        !/^application\/(?:[\w.-]+\+)?json(?:\s*;|$)/i.test(
          req.headers["content-type"] ?? "",
        ) ||
        req.headers["content-encoding"]
      )
        return fail(415, "Expected uncompressed JSON");
      try {
        const chunks = [];
        let bytes = 0;
        for await (const chunk of req) {
          bytes += chunk.length;
          if (bytes > 16 * 1024 * 1024)
            return fail(413, "Request exceeds 16 MiB");
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks);
        const data = JSON.parse(body);
        if (!data || typeof data !== "object")
          return fail(400, "Expected an object");
        if (
          !Array.isArray(data) ||
          options.fields?.length ||
          options.transform
        ) {
          let report;
          const next = optimizeRequest(data, {
            ...options,
            onReport: (r) => {
              report = r;
              options.onReport?.(r);
            },
          });
          if (report.compressed) body = Buffer.from(JSON.stringify(next));
        }
      } catch {
        return fail(400, "Invalid JSON or transform");
      }
    }
    const outgoing = headers(req.headers);
    if (body) outgoing["content-length"] = body.length;
    const call = transport.request(
      url,
      { method: req.method, path: req.url, headers: outgoing },
      (reply) => {
        const h = headers(reply.headers);
        delete h["set-cookie"];
        delete h["location"];
        res.writeHead(reply.statusCode, h);
        pipeline(reply, res, () => {});
      },
    );
    call.on("error", () => fail(502, "Upstream unavailable"));
    call.setTimeout(300000, () => call.destroy());
    res.on("close", () => call.destroy());
    call.end(body);
  });
  return server.listen(Number(port), "127.0.0.1");
}
