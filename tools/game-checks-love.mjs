import assert from "node:assert/strict";

async function tap(page, key) {
  await page.keyboard.down(key);
  await page.waitForTimeout(150);
  await page.keyboard.up(key);
  await page.waitForTimeout(200);
}

async function image({ page, frame }) {
  const box = await frame.locator("#canvas").boundingBox();
  assert.ok(
    box?.width === 1280 && box.height === 720,
    "SPPPD canvas must fill the fixed desktop viewport",
  );
  const png = await page.screenshot({ clip: box });
  // Read compositor pixels; WebGL may clear its own drawing buffer between frames.
  return page.evaluate(async (bytes) => {
    const bitmap = await createImageBitmap(
      new Blob([new Uint8Array(bytes)], { type: "image/png" }),
    );
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const pixel = (x, y) =>
      Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3);
    const count = (x, y, w, h, predicate) => {
      const data = ctx.getImageData(x, y, w, h).data;
      let result = 0;
      for (let i = 0; i < data.length; i += 4)
        if (predicate(data[i], data[i + 1], data[i + 2])) result++;
      return result;
    };
    const red = (r, g, b) => r > 190 && g < 70 && b < 80;
    const light = (r, g, b) => r > 220 && g > 210 && b > 200;
    const result = {
      // The main menu alone has this full-height red board boundary.
      menu: [pixel(513, 100), pixel(513, 650)].every(([r, g, b]) =>
        red(r, g, b),
      ),
      // Speed is right-aligned before the gear box. A second digit lights this
      // rectangle only once the player's speed exceeds 9 km/h (or mph).
      speedTens: count(1135, 640, 35, 34, light),
      // Quick Race's pause panel has three rows, with a red/white top kerb.
      pauseRed: count(450, 216, 380, 6, red),
      pauseWhite: count(450, 216, 380, 6, light),
      pauseDark: count(460, 226, 360, 135, (r, g, b) => Math.max(r, g, b) < 65),
    };
    bitmap.close();
    return result;
  }, Array.from(png));
}

async function until(page, predicate, label, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (!(await predicate())) {
    assert.ok(Date.now() < deadline, `SPPPD timed out waiting for ${label}`);
    await page.waitForTimeout(250);
  }
}

async function savedSettings(game) {
  return game.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open("/home/web_user/love");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains("FILE_DATA")) {
            db.close();
            resolve(null);
            return;
          }
          const read = db
            .transaction("FILE_DATA")
            .objectStore("FILE_DATA")
            .get("/home/web_user/love/spppd/settings.lua");
          read.onsuccess = () => {
            const row = read.result;
            db.close();
            resolve(row ? new TextDecoder().decode(row.contents) : null);
          };
          read.onerror = () => {
            db.close();
            reject(read.error);
          };
        };
      }),
  );
}

export async function checkSpppd(args) {
  const { page, frame, child } = args;
  await frame.locator("#cover").waitFor({ state: "hidden" });
  await frame.locator("#canvas").waitFor({ state: "visible" });
  await (
    await child()
  ).waitForFunction(() => {
    const box = document.getElementById("canvas").getBoundingClientRect();
    return box.width === 1280 && box.height === 720;
  });
  // The cover hides when WASM is ready; the game still renders its splash and
  // loads procedural textures/audio before entering the real main menu.
  await until(page, async () => (await image(args)).menu, "main menu");

  // SETTINGS is the seventh desktop row. Moving the pointer onto UNITS then
  // using Right exercises the real UI and writes through the upstream save bridge.
  await frame.locator("#canvas").click({ position: { x: 200, y: 319 } });
  await page.waitForTimeout(300);
  await page.mouse.move(200, 309);
  await page.waitForTimeout(200);
  await tap(page, "ArrowRight");
  let settings;
  await until(
    page,
    async () => {
      settings = await savedSettings(await child());
      return /\["units"\] = "mph"/.test(settings ?? "");
    },
    "settings saved to the stable IndexedDB identity",
    15000,
  );
  await tap(page, "Escape");
  await until(
    page,
    async () => (await image(args)).menu,
    "return to main menu",
  );

  // QUICK RACE is the first row. A physical click removes ambiguity about
  // focus left over from settings, and starts the real countdown directly.
  await frame.locator("#canvas").click({ position: { x: 200, y: 139 } });
  await until(
    page,
    async () => !(await image(args)).menu,
    "Quick Race countdown",
    10000,
  );
  const stopped = await image(args);
  assert.ok(
    stopped.speedTens < 20,
    `SPPPD did not begin on a stationary grid (${stopped.speedTens})`,
  );
  let driven;
  await page.keyboard.down("w");
  try {
    // The start lights take a few seconds. Watch the player's speed HUD, not
    // general animation: the AI and menu background move even without input.
    await until(
      page,
      async () => {
        driven = await image(args);
        return driven.speedTens > 40;
      },
      "W accelerating the player's car above a single-digit speed",
      20000,
    );
    await page.keyboard.down("d");
    await page.waitForTimeout(350);
  } finally {
    await page.keyboard.up("d").catch(() => {});
    await page.keyboard.up("w").catch(() => {});
  }
  const paused = (sample) =>
    sample.pauseRed > 500 &&
    sample.pauseWhite > 500 &&
    sample.pauseDark > 30000;
  await tap(page, "Escape");
  await until(
    page,
    async () => paused(await image(args)),
    "real pause panel",
    10000,
  );
  await tap(page, "Enter");
  await until(
    page,
    async () => !paused(await image(args)),
    "RESUME dismissing pause",
    10000,
  );

  // Reload the same immutable URL and confirm the genuine settings write is
  // still in the origin-wide save mount, independent of the release directory.
  const game = await child();
  await game.goto(game.url(), { waitUntil: "domcontentloaded" });
  await frame.locator("#cover").waitFor({ state: "hidden" });
  await (
    await child()
  ).waitForFunction(() => {
    const box = document.getElementById("canvas").getBoundingClientRect();
    return box.width === 1280 && box.height === 720;
  });
  await until(
    page,
    async () => (await image(args)).menu,
    "main menu after reload",
  );
  assert.equal(
    await savedSettings(await child()),
    settings,
    "SPPPD settings did not survive reload",
  );
}
