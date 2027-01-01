import { ranks } from "./ranks.js";
import { resolve } from "node:path";
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
const read = (f) => readFileSync(f, "utf8");
const samples = [
  "checkout.html",
  "api.yaml",
  "device.json",
  "session.log",
  "robot.json",
];
const result = await build({
  entryPoints: ["studio/app.js"],
  bundle: true,
  minify: true,
  write: false,
  platform: "browser",
  target: "es2022",
  define: {
    SAMPLES: JSON.stringify(
      Object.fromEntries(samples.map((f) => [f, read("examples/" + f)])),
    ),
  },
});
const font = (name) =>
  readFileSync(
    "node_modules/@fontsource-variable/" +
      name +
      "/files/" +
      name +
      "-latin-wght-normal.woff2",
  ).toString("base64");
const css = read("studio/style.css")
  .replace("INTER_FONT", font("inter"))
  .replace("MONO_FONT", font("jetbrains-mono"));
const notices = [
  "lucide",
  "parse5",
  "entities",
  "gpt-tokenizer",
  "yaml",
  "@fontsource-variable/inter",
  "@fontsource-variable/jetbrains-mono",
]
  .map((name) => name + "\n" + read("node_modules/" + name + "/LICENSE"))
  .join("\n");
const script = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
writeFileSync(
  "docs/index.html",
  read("studio/template.html")
    .replace("{{VERSION}}", JSON.parse(read("package.json")).version)
    .replace("/*STYLE*/", () => css)
    .replace("/*SCRIPT*/", () => script) +
    "\n<!--" +
    notices.replaceAll("--", "- -") +
    "-->",
);

// Standalone runtime survives npm's temporary npx checkout being removed.
const { mkdirSync } = await import("node:fs");
mkdirSync("runtime", { recursive: true });
await build({
  entryPoints: ["src/hook-engine.js"],
  plugins: [
    {
      name: "hook-counter",
      setup(build) {
        build.onResolve({ filter: /^\.\/core\.js$/ }, () => ({
          path: resolve("src/fast-tokens.js"),
        }));
      },
    },
  ],
  platform: "node",
  format: "cjs",
  target: "node22",
  bundle: true,
  minify: true,
  outfile: "runtime/engine.cjs",
  footer: { js: "/*\n" + notices.replaceAll("*/", "* /") + "\n*/" },
});

writeFileSync("runtime/ranks.bin", ranks());
