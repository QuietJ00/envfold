import { observe } from "../src/index.js";
const rows = [];
for (const file of [
  "checkout.html",
  "api.yaml",
  "robot.json",
  "device.json",
  "session.log",
]) {
  const { stats } = await observe("examples/" + file);
  const { input, output, saved, omitted } = stats;
  rows.push({ file, input, output, saved: saved + "%", omitted });
}
console.table(rows);

import { readFile } from "node:fs/promises";
import { optimizeRequest } from "../src/agent.js";
const html = await readFile("examples/checkout.html", "utf8");
const request = {
  input: [
    { role: "user", content: "How do I pay?" },
    { type: "function_call_output", call_id: "demo", output: html },
  ],
};
let report;
const samples = [];
for (let i = 0; i < 101; i++) {
  const start = performance.now();
  optimizeRequest(request, { onReport: (r) => (report = r) });
  if (i) samples.push(performance.now() - start);
}
samples.sort((a, b) => a - b);
console.log("Tool output only, o200k_base. Local processing, no model call.", {
  ...report,
  medianMs: +samples[49].toFixed(3),
  p95Ms: +samples[94].toFixed(3),
});
