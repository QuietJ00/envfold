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
