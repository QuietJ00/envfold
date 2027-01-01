import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import engine from "../../runtime/engine.cjs";
const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const rows = JSON.parse(read("runs.json"));
const seen = new Set();
const groups = new Map();
for (const row of rows) {
  const {
    group,
    client,
    task,
    rep,
    on,
    correct,
    possible,
    checks,
    prompt,
    output,
    seconds,
  } = row;
  const key = JSON.stringify([client, task, rep, on]);
  assert(!seen.has(key));
  seen.add(key);
  assert.equal(row.exit, 0);
  assert.equal(correct, Object.values(checks).filter(Boolean).length);
  assert.equal(possible, Object.keys(checks).length);
  assert.deepEqual(
    Object.keys(checks).sort(),
    Object.keys(JSON.parse(read("fixtures/" + task + "/expected.json"))).sort(),
  );
  assert(seconds > 0 && prompt > 0 && output >= 0);
  if (!on) assert.equal(row.rewrites.length, 0);
  const pair = rows.find(
    (r) =>
      r.client === client && r.task === task && r.rep === rep && r.on !== on,
  );
  assert(pair && pair.group === group && pair.model === row.model);
  for (const label of [group, group + " / " + client]) {
    const id = label + (on ? " on" : " off");
    const total = groups.get(id) ?? {
      n: 0,
      tokens: 0,
      seconds: 0,
      correct: 0,
      possible: 0,
    };
    total.n++;
    total.tokens += prompt + output;
    total.seconds += seconds;
    total.correct += correct;
    total.possible += possible;
    groups.set(id, total);
  }
}
console.table(
  Object.fromEntries(
    [...groups].map(([k, v]) => [
      k,
      {
        ...v,
        seconds: +v.seconds.toFixed(3),
        mean: +(v.seconds / v.n).toFixed(3),
      },
    ]),
  ),
);
for (const task of new Set(rows.map((r) => r.task))) {
  const raw = read("fixtures/" + task + "/sample.txt");
  const result = engine.shorten(raw);
  assert(result && result.after <= result.before * 0.8);
  const body = result.text.slice(result.text.indexOf("\n") + 1);
  if (task.endsWith("data")) {
    const { columns, rows } = JSON.parse(body);
    assert.deepEqual(
      rows.map((r) => Object.fromEntries(columns.map((k, i) => [k, r[i]]))),
      JSON.parse(raw),
    );
  } else if (task.endsWith("log")) {
    assert.equal(
      body.replace(/^(.+)  \[×(\d+) identical lines\]$/gm, (_, line, n) =>
        Array(Number(n)).fill(line).join("\n"),
      ),
      raw,
    );
  } else {
    assert.match(body, /action="\/orders"/);
    assert.match(body, /method=["']?post/);
    assert.match(body, /id=["']?pay/);
  }
  console.log(task, result.before, "→", result.after);
}
