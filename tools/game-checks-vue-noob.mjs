import assert from "node:assert/strict";
import { observeAssetRequests } from "./asset-idle.mjs";

function tetrisSave() {
  const raw = localStorage.getItem("VUE_TETRIS");
  return raw ? JSON.parse(decodeURIComponent(atob(raw))) : null;
}

export async function checkVueTetris({ page, frame, child }) {
  await frame.locator(".app").waitFor();
  const game = await child();
  assert.equal(
    await game.title(),
    "T E T R I S",
    "Fresh Tetris must open in English",
  );
  await game.waitForFunction(() => localStorage.getItem("VUE_TETRIS") !== null);
  await frame.locator(".app").click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("Space");
  await game.waitForFunction(() => {
    const raw = localStorage.getItem("VUE_TETRIS");
    if (!raw) return false;
    const save = JSON.parse(decodeURIComponent(atob(raw)));
    return save.cur && !save.pause && !save.lock;
  });
  const before = await game.evaluate(tetrisSave);
  await page.keyboard.press("ArrowLeft");
  await game.waitForFunction((column) => {
    const save = JSON.parse(
      decodeURIComponent(atob(localStorage.getItem("VUE_TETRIS"))),
    );
    return save.cur.xy[1] < column;
  }, before.cur.xy[1]);
  await page.keyboard.press("Space");
  await game.waitForFunction((points) => {
    const save = JSON.parse(
      decodeURIComponent(atob(localStorage.getItem("VUE_TETRIS"))),
    );
    return save.points > points && !save.lock && !save.drop;
  }, before.points);
  await page.keyboard.press("p");
  await game.waitForFunction(
    () =>
      JSON.parse(decodeURIComponent(atob(localStorage.getItem("VUE_TETRIS"))))
        .pause,
  );
  const saved = await game.evaluate(tetrisSave);
  assert.ok(
    saved.matrix.flat().some(Boolean),
    "Drop must lock real cells into the board",
  );
  await page.waitForTimeout(100);
  const expectedBoard = saved.matrix.map((row) => [...row]);
  saved.cur.shape.forEach((row, y) =>
    row.forEach((cell, x) => {
      if (cell && saved.cur.xy[0] + y >= 0)
        expectedBoard[saved.cur.xy[0] + y][saved.cur.xy[1] + x] = 1;
    }),
  );
  const cells = await frame
    .locator(".matrix p")
    .evaluateAll((rows) =>
      rows.map((row) =>
        [...row.children].map((cell) => Number(cell.classList.contains("c"))),
      ),
    );
  assert.deepEqual(
    cells,
    expectedBoard,
    "Saved drop and current piece were not rendered on the board",
  );
  const board = await frame.locator(".matrix").innerHTML();
  await Promise.all([
    game.waitForNavigation({ waitUntil: "load" }),
    game.evaluate(() => location.reload()),
  ]);
  await frame.locator(".app").waitFor();
  const restored = await game.evaluate(tetrisSave);
  assert.equal(
    restored.points,
    saved.points,
    "Tetris points did not survive reload",
  );
  assert.deepEqual(
    restored.matrix,
    saved.matrix,
    "Tetris board did not survive reload",
  );
  assert.equal(restored.pause, true);
  assert.equal(
    await frame.locator(".matrix").innerHTML(),
    board,
    "Restored board was not rendered",
  );
}

async function clickGame(page, frame, x, y) {
  const box = await frame.locator("canvas").boundingBox();
  assert.ok(box?.width && box?.height, "Noob Parkour has no playable canvas");
  await page.mouse.click(
    box.x + (box.width * x) / 480,
    box.y + (box.height * y) / 270,
  );
}

async function portalPosition(page, frame) {
  const box = await frame.locator("canvas").boundingBox();
  assert.ok(box?.width && box?.height, "Noob Parkour canvas did not render");
  const png = await page.screenshot({ clip: box });
  // Read compositor pixels: the game uses WebGL with a cleared drawing buffer.
  // The solid magenta portal is fixed in the world; only real player movement
  // can shift its horizontal position through the following camera.
  return page.evaluate(
    async (bytes) => {
      const image = await createImageBitmap(
        new Blob([new Uint8Array(bytes)], { type: "image/png" }),
      );
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0, 1280, 720);
      const pixels = ctx.getImageData(0, 180, 1280, 320).data;
      let count = 0,
        xsum = 0;
      for (let y = 0; y < 320; y++)
        for (let x = 0; x < 1280; x++) {
          const i = (y * 1280 + x) * 4;
          if (pixels[i] > 170 && pixels[i + 1] < 150 && pixels[i + 2] > 170) {
            count++;
            xsum += x;
          }
        }
      return { count, x: count ? xsum / count : 0 };
    },
    [...png],
  );
}

export async function checkNoobParkour({ page, frame, child }) {
  await frame.locator("canvas").waitFor();
  const game = await child();
  await game.waitForFunction(
    () => localStorage.getItem("current_language") !== null,
  );
  assert.equal(
    await game.evaluate(() => bridge.platform.sdk),
    null,
    "Portal SDK must stay unavailable",
  );
  // A real flag click exercises the game's original preference write path.
  await clickGame(page, frame, 455, 250);
  await game.waitForFunction(
    () => localStorage.getItem("current_language") === "ru",
  );
  const waitForAssets = observeAssetRequests(page);
  await Promise.all([
    game.waitForNavigation({ waitUntil: "load" }),
    game.evaluate(() => location.reload()),
  ]);
  await frame.locator("canvas").waitFor();
  await waitForAssets();
  await game.waitForFunction(
    () => document.querySelector("#loader").style.display === "none",
  );
  assert.equal(
    await game.evaluate(() => localStorage.getItem("current_language")),
    "ru",
    "Noob language did not survive reload",
  );
  await clickGame(page, frame, 240, 205); // Start.
  await page.waitForTimeout(350);
  await clickGame(page, frame, 120, 82.5); // Level 1, always unlocked.
  let before;
  for (let i = 0; i < 40; i++) {
    before = await portalPosition(page, frame);
    if (before.count > 2000 && Math.abs(before.x - 640) < 25) break;
    await page.waitForTimeout(100);
  }
  assert.ok(
    before.count > 2000 && Math.abs(before.x - 640) < 25,
    `Noob first level did not show its start portal: ${JSON.stringify(before)}`,
  );
  await page.waitForTimeout(200);
  const stationary = await portalPosition(page, frame);
  assert.ok(
    Math.abs(stationary.x - before.x) < 10,
    "Start portal drifted without player input",
  );
  await frame.locator("canvas").click({ position: { x: 10, y: 200 } });
  let moved;
  for (let burst = 0; burst < 4; burst++) {
    await page.keyboard.down("ArrowRight");
    try {
      await page.waitForTimeout(200);
    } finally {
      await page.keyboard.up("ArrowRight");
    }
    moved = await portalPosition(page, frame);
    if (moved.count > 1000 && stationary.x - moved.x > 45) break;
  }
  assert.ok(
    moved.count > 1000 && stationary.x - moved.x > 45,
    `Noob player input did not move through the level: ${JSON.stringify({ stationary, moved })}`,
  );
}
