import { registry } from "../src/clients.js";
import pkg from "../package.json" with { type: "json" };
import { chromium } from "playwright-core";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: process.env.ENVFOLD_BROWSER || "chrome",
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    locale: "en-US",
  });
  page.on("pageerror", (e) => console.log(e.message));
  page.on("console", (c) => console.log(c.text().slice(0, 125)));
  await page.goto(
    process.env.STUDIO_URL || pathToFileURL(resolve("docs/index.html")).href,
  );
  await page.screenshot({ path: "/tmp/envfold-wide.png", fullPage: true });
  console.log(await page.locator("#result").innerText());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#language").click();
  await page.screenshot({ path: "/tmp/envfold-mobile.png", fullPage: true });
  assert.match(await page.locator("#result").innerText(), /Place order/);
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await page.selectOption("#sample", "robot.json");
  await page.locator("#baseline").click();
  await page.fill("#raw", (await page.inputValue("#raw")).replace("82", "67"));
  await page.click("[data-mode=diff]");
  assert.match(await page.innerText("#result"), /82.*\n.*67/);
  await page.click("[data-mode=json]");
  assert.equal(JSON.parse(await page.innerText("#result")).type, "source");
  await page.click("#download");
  await page.click("#theme");
  await page.click("#reset");
  await page.click("#empty");
  await page.fill("#raw", "<button>Order</button><script>alert(1)</script>");
  await page.fill("#goal", "Order");
  assert.match(await page.innerText("#result"), /Order/);
  await page.fill("#budget", "3");
  assert.equal(await page.innerText("#out"), "0");
  await page.setInputFiles("#file", "examples/api.yaml");
  await page.waitForFunction(() =>
    document.getElementById("result").textContent.includes("inventory"),
  );
  await page.click("#help");
  assert.equal(
    await page.innerText("#setup code"),
    `npx --yes github:QuietJ00/envfold#v${pkg.version} install`,
  );
  const help = await page.innerText("#setup");
  for (const client of Object.values(registry))
    assert(help.includes(client.label));
  await page.click("#close");
  console.log("Studio checks passed");
} finally {
  await browser.close();
}
