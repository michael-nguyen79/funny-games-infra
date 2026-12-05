import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { chromium } from "playwright";
import { chromiumLaunchOptions } from "./game-checks.mjs";
import { waitForSandsState } from "./game-checks-sands.mjs";
let browser;
before(async () => {
  browser = await chromium.launch(chromiumLaunchOptions());
});
after(async () => {
  await browser?.close();
});
test("logical readiness does not wait for a presentation frame", async () => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.setContent('<body data-phase="loading">Renderer waiting</body>');
    await page.evaluate(() => {
      window.requestAnimationFrame = () => 0;
    });
    await waitForSandsState(
      page.mainFrame(),
      () => {
        if (!window.readinessStarted) {
          window.readinessStarted = true;
          setTimeout(() => {
            document.body.dataset.phase = "ready";
          }, 100);
        }
        return document.body.dataset.phase === "ready";
      },
      undefined,
      2000,
    );
    assert.equal(
      await page.locator("body").getAttribute("data-phase"),
      "ready",
    );
  } finally {
    await context.close();
  }
});
test("an inert logical state still times out when frames are stalled", async () => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.setContent('<body data-phase="loading">No progress</body>');
    context.setDefaultTimeout(150);
    await page.evaluate(() => {
      window.requestAnimationFrame = () => 0;
    });
    await assert.rejects(
      waitForSandsState(
        page.mainFrame(),
        () => document.body.dataset.phase === "ready",
      ),
      /Timeout/,
    );
    assert.equal(
      await page.locator("body").getAttribute("data-phase"),
      "loading",
    );
  } finally {
    await context.close();
  }
});
