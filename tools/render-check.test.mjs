import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { chromium } from "playwright";
import { assertCanvasRendered } from "./render-check.mjs";

let browser, page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 320, height: 240 } });
});
after(async () => browser?.close());

test("a visible canvas with a flat black buffer fails rendering verification", async () => {
  await page.setContent(
    '<style>body{margin:0}</style><canvas width="320" height="240"></canvas>',
  );
  await page.evaluate(() => {
    const ctx = document.querySelector("canvas").getContext("2d");
    ctx.fillStyle = "black";
    ctx.fillRect(0, 0, 320, 240);
  });
  await assert.rejects(
    assertCanvasRendered(page, page.locator("canvas")),
    /blank/,
  );
});

test("an invisible ancestor cannot pass with a live canvas buffer", async () => {
  await page.setContent(
    '<div style="opacity:0"><canvas width="320" height="200"></canvas></div>',
  );
  await page.evaluate(() => {
    const ctx = document.querySelector("canvas").getContext("2d");
    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = `hsl(${i * 22},80%,50%)`;
      ctx.fillRect(i * 20, 0, 20, 200);
    }
  });
  await assert.rejects(
    assertCanvasRendered(page, page.locator("canvas")),
    /visible/,
  );
});

test("rendered scene colors are read from actual compositor output", async () => {
  await page.setContent(
    '<style>body{margin:0}</style><canvas width="320" height="240"></canvas>',
  );
  await page.evaluate(() => {
    const ctx = document.querySelector("canvas").getContext("2d");
    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = `hsl(${i * 22},80%,50%)`;
      ctx.fillRect(i * 20, 0, 20, 240);
    }
  });
  const result = await assertCanvasRendered(page, page.locator("canvas"));
  assert.ok(result.colors >= 8);
  assert.equal(result.width, 320);
  assert.equal(result.height, 240);
});
