import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { readBundle } from "./release.mjs";
if (process.env.AWS_SECRET_ACCESS_KEY || process.env.CLOUDFLARE_API_TOKEN)
  throw new Error(
    "Public browser verification must run without production credentials",
  );
const { manifest: m } = await readBundle(process.argv[2]);
const out = process.argv[3];
if (!out) throw new Error("Verification output path required");
const expected = new URL(m.entrypoint).origin,
  parent = "https://funnygames.dpdns.org/__release_verify__";
const browser = await chromium.launch();
try {
  const context = await browser.newContext({
      viewport: { width: 1100, height: 800 },
    }),
    errors = [];
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url === parent)
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><title>Release verification</title><iframe title="${m.id}" sandbox="allow-scripts allow-same-origin${m.id === "10block" ? " allow-popups" : ""}" allow="fullscreen" style="width:100%;height:760px;border:0" src="${m.entrypoint}"></iframe></html>`,
      });
    if (
      ![expected, "https://funnygames.dpdns.org"].includes(new URL(url).origin)
    ) {
      errors.push(`External runtime request: ${url}`);
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (new URL(r.url()).origin === expected && r.status() >= 400)
      errors.push(`${r.status()} ${r.url()}`);
  });
  await page.goto(parent, { waitUntil: "domcontentloaded", timeout: 30000 });
  const frame = page.frameLocator("iframe");
  if (m.id === "2048") {
    await frame.locator(".tile").first().waitFor();
    await frame.locator("body").click({ position: { x: 8, y: 8 } });
    for (const key of ["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"])
      await page.keyboard.press(key);
    assert.ok((await frame.locator(".tile").count()) >= 2);
    await frame.locator(".restart-button").click();
    const child = page.frames().find((f) => f.url().startsWith(m.entrypoint));
    await child.waitForFunction(
      () => document.querySelectorAll(".tile").length === 2,
    );
    assert.equal(await frame.locator(".tile").count(), 2);
  }
  if (m.id === "10block") {
    await frame
      .getByRole("button", { name: /tap to play with sound/i })
      .waitFor();
    const popup = context.waitForEvent("page", { timeout: 10000 });
    await frame.getByRole("link", { name: "Rules", exact: true }).click();
    const rules = await popup;
    await rules.waitForLoadState();
    assert.match(rules.url(), /rules.html$/);
    await rules.close();
    await frame
      .getByRole("button", { name: /tap to play with sound/i })
      .click();
    assert.equal(await frame.locator(".board__cell").count(), 100);
  }
  if (m.id === "pocket-aces") {
    await frame.getByRole("button", { name: "NEW RUN", exact: true }).click();
    await frame.locator(".title-screen").waitFor({ state: "detached" });
    assert.ok((await frame.locator("button").count()) > 0);
  }
  if (m.id === "ordinary-puzzles") {
    await frame.getByRole("button", { name: /^small$/i }).click();
    await frame
      .locator('[data-testid="puzzle-board"]')
      .waitFor({ timeout: 30000 });
  }
  if (m.id === "rush") {
    await frame.locator("canvas").waitFor();
    await frame.locator("#randomButton").click();
    await page.waitForFunction(() => {
      const f = document.querySelector("iframe");
      return !!f;
    });
    const child = page.frames().find((f) => f.url().startsWith(m.entrypoint));
    await child.waitForFunction(() =>
      /^[A-Zox.]{36}\/\d+$/.test(location.hash.slice(1)),
    );
    await frame.locator("#resetButton").click();
    assert.equal(await frame.locator("#numMoves").innerText(), "0");
    await frame.locator("#undoButton").click();
  }
  await page.waitForLoadState("networkidle");
  if (errors.length) throw new Error(errors.join("\n"));
  const report = {
    status: "passed",
    kind: "public-browser",
    id: m.id,
    releaseId: m.releaseId,
    sourceRevision: m.sourceRevision,
    artifactSha256: m.artifactSha256,
    entrypoint: m.entrypoint,
  };
  await writeFile(out, JSON.stringify(report, null, 2) + "\n");
  console.log(
    `PASS ${m.id}: public CDN startup/gameplay in canonical portal frame`,
  );
} finally {
  await browser.close();
}
