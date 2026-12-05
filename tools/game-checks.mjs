import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { checkBabylon } from "./game-checks-babylon.mjs";
import { checkJunction, checkRookie } from "./game-checks-typescript.mjs";
import { checkSpppd } from "./game-checks-love.mjs";
import { checkDriveMad } from "./game-checks-drive.mjs";
import { observeAssetRequests } from "./asset-idle.mjs";
import { checkDungeonScoundrel } from "./game-checks-dungeon.mjs";
import { checkVueTetris, checkNoobParkour } from "./game-checks-vue-noob.mjs";
import { checkShiftingSands } from "./game-checks-sands.mjs";
import { checkTerminalTanks } from "./game-checks-terminal.mjs";
import { observeSandsMedia } from "./sands-media.mjs";

const checks = Object.freeze({
  2048: check2048,
  "10block": check10block,
  "pocket-aces": checkPocketAces,
  "ordinary-puzzles": checkOrdinaryPuzzles,
  rush: checkRush,
  rota: checkRota,
  "supertux-classic": checkSuperTux,
  "tiny-crate": checkTinyCrate,
  openhole: checkOpenhole,
  stitchfall: checkStitchfall,
  mah: checkMah,
  "babylonjs-boomer-shooter": checkBabylon,
  "drive-mad": checkDriveMad,
  junction: checkJunction,
  rookie: checkRookie,
  spppd: checkSpppd,
  "shifting-sands": checkShiftingSands,
  "vue-tetris": checkVueTetris,
  "noob-parkour": checkNoobParkour,
  "terminal-tanks": checkTerminalTanks,
  "dungeon-scoundrel": checkDungeonScoundrel,
});
export const GAME_IDS = Object.freeze(Object.keys(checks));
function profile(id) {
  if (!Object.hasOwn(checks, id))
    throw new Error(`Unhandled game browser profile: ${id}`);
  return checks[id];
}
export function gameViewport(id) {
  profile(id);
  return id === "openhole"
    ? { width: 720, height: 1280 }
    : { width: 1280, height: 720 };
}
export function chromiumLaunchOptions() {
  return {
    ...(process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH }
      : {}),
    args: [
      "--enable-webgl",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  };
}
function escapeAttribute(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
}
export function portalDocument(id, entrypoint) {
  profile(id);
  if (id === "shifting-sands") {
    // Upstream skips its title for navigator.webdriver. Exercise the normal
    // player menu explicitly, with its low render preset for software WebGL;
    // both are shipped URL options and leave simulation/save data unchanged.
    const url = new URL(entrypoint);
    url.searchParams.set("title", "");
    url.searchParams.set("quality", "low");
    entrypoint = url.href;
  }
  return `<!doctype html><html lang="en"><title>Release verification</title><link rel="icon" href="data:,"><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;overflow:hidden}iframe{display:block}</style><iframe title="${id}" sandbox="allow-scripts allow-same-origin${id === "10block" ? " allow-popups" : ""}${id === "babylonjs-boomer-shooter" ? " allow-pointer-lock" : ""}" allow="fullscreen; autoplay; gamepad" src="${escapeAttribute(entrypoint)}"></iframe></html>`;
}

// Shared by exact-object local serving and the real public CDN check. Only the
// parent document is synthesized: engine, pack, audio worklets and assets always
// use real network requests, including browser fetches Playwright cannot intercept.
export async function verifyGameInPortal(
  browser,
  {
    id,
    entrypoint,
    parentUrl = "https://funnygames.dpdns.org/__release_verify__",
    timeoutMs = 180000,
    failureScreenshot,
  },
) {
  const check = profile(id);
  const expected = new URL(entrypoint).origin;
  const parentOrigin = new URL(parentUrl).origin;
  const releaseBase = new URL(".", entrypoint).pathname;
  const context = await browser.newContext({ viewport: gameViewport(id) });
  // Chromium requires an explicit local-network grant when the canonical HTTPS
  // verification parent embeds the exact-object loopback HTTP fixture. Public
  // CDN checks receive no extra permission.
  if (
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(entrypoint).hostname)
  ) {
    await context.grantPermissions(["local-network-access"], {
      origin: parentOrigin,
    });
  }
  context.setDefaultTimeout(timeoutMs);
  context.setDefaultNavigationTimeout(Math.min(timeoutMs, 30000));
  const errors = [],
    logs = [];
  let page, media;
  const watch = (tab) => {
    tab.on("pageerror", (error) => errors.push(error.message));
    tab.on("console", (message) => {
      const text = message.text();
      logs.push(text);
      // Rush's existing optional device-motion probe is denied by the portal's
      // accelerometer policy. It does not participate in pointer gameplay.
      const deniedMotion =
        id === "rush" &&
        /^Permissions policy violation: accelerometer is not allowed in this document\.$/.test(
          text,
        );
      if (
        !deniedMotion &&
        (message.type() === "error" ||
          /SCRIPT ERROR|Parse Error|\bERROR:|RuntimeError|Aborted\(/.test(text))
      )
        errors.push(text);
    });
    tab.on("response", (response) => {
      if (
        new URL(response.url()).origin === expected &&
        response.status() >= 400
      )
        errors.push(`${response.status()} ${response.url()}`);
    });
    tab.on("requestfailed", (request) => {
      if (
        new URL(request.url()).origin === expected &&
        !media?.handles(request)
      )
        errors.push(
          `Failed runtime request: ${request.url()} (${request.failure()?.errorText})`,
        );
    });
  };
  context.on("page", watch);
  try {
    if (id === "shifting-sands")
      media = await observeSandsMedia(context, entrypoint);
    await context.route("**/*", (route) => {
      const url = route.request().url();
      if (url === parentUrl)
        return route.fulfill({
          contentType: "text/html",
          body: portalDocument(id, entrypoint),
        });
      const runtime = new URL(url);
      if (["http:", "https:"].includes(runtime.protocol)) {
        if (runtime.origin !== expected) {
          errors.push(`External runtime request: ${url}`);
          return route.abort();
        }
        if (!runtime.pathname.startsWith(releaseBase)) {
          errors.push(
            `Runtime request outside release base ${releaseBase}: ${url}`,
          );
          return route.abort();
        }
      } else if (!["blob:", "data:"].includes(runtime.protocol)) {
        errors.push(`Unsupported runtime request: ${url}`);
        return route.abort();
      }
      return route.continue();
    });
    page = await context.newPage();
    const waitForAssets = observeAssetRequests(page, {
      ignoreRequest: media?.observes,
    });
    await page.goto(parentUrl, { waitUntil: "domcontentloaded" });
    const frame = page.frameLocator("iframe");
    const child = async () => {
      await frame.locator("body").waitFor({ state: "attached" });
      const result = page
        .frames()
        .find((candidate) => candidate.url().startsWith(entrypoint));
      assert.ok(
        result,
        `${id}: game frame did not load the release entrypoint`,
      );
      return result;
    };
    const waitFor = async (predicate, label) => {
      const deadline = Date.now() + timeoutMs;
      while (!predicate()) {
        if (errors.length) throw new Error(errors.join("\n"));
        if (Date.now() > deadline)
          throw new Error(`${id}: timed out waiting for ${label}`);
        await page.waitForTimeout(50);
      }
    };
    const marker = (text, start = 0) =>
      waitFor(
        () =>
          logs
            .slice(start)
            .some((line) => line === text || line.startsWith(`${text} `)),
        text,
      );
    await check({
      id,
      page,
      frame,
      child,
      context,
      logs,
      marker,
      waitFor,
      waitForAssets,
    });
    // Include gesture-triggered worklets and media bodies. An iframe reload
    // with music can leave Chromium's networkidle lifecycle marker unset even
    // after every request has finished; observe the requests themselves.
    await waitForAssets({
      timeoutMs: Math.min(timeoutMs, 15000),
    });
    await media?.verify();
    if (errors.length) throw new Error(errors.join("\n"));
    return { id, console: logs };
  } catch (error) {
    if (failureScreenshot && page) {
      await mkdir(path.dirname(failureScreenshot), { recursive: true });
      await page
        .screenshot({ path: failureScreenshot, timeout: 5000 })
        .catch(() => {});
      await writeFile(
        `${failureScreenshot}.log`,
        [...logs, ...errors, String(error)].join("\n"),
      ).catch(() => {});
    }
    throw new Error(
      `${id}: browser startup/gameplay verification failed: ${[...new Set(errors), error.message].join("\n")}`,
      { cause: error },
    );
  } finally {
    await context.close();
  }
}

async function check2048({ page, frame, child }) {
  await frame.locator(".tile").first().waitFor();
  const before = await frame.locator(".tile").allTextContents();
  await frame.locator("body").click({ position: { x: 8, y: 8 } });
  for (const key of ["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(180);
  }
  assert.ok((await frame.locator(".tile").count()) >= 2, "2048 did not start");
  assert.notDeepEqual(
    await frame.locator(".tile").allTextContents(),
    before,
    "2048 ignored gameplay keys",
  );
  await frame.locator(".restart-button").click();
  await (
    await child()
  ).waitForFunction(() => document.querySelectorAll(".tile").length === 2);
  assert.equal(await frame.locator(".tile").count(), 2);
}
async function check10block({ page, frame, context, child }) {
  const gate = frame.getByRole("button", { name: /tap to play with sound/i });
  await gate.waitFor();
  const popup = context.waitForEvent("page");
  await frame.getByRole("link", { name: "Rules", exact: true }).click();
  const rules = await popup;
  await rules.waitForLoadState();
  assert.match(rules.url(), /rules.html$/);
  await rules.close();
  await gate.click();
  assert.equal(await frame.locator(".board__cell").count(), 100);
  const source = await frame
    .locator(".tray__slot[data-piece-id]")
    .first()
    .boundingBox();
  const target = await frame
    .locator('.board__cell[data-row="0"][data-col="0"]')
    .boundingBox();
  assert.ok(source && target, "10block has no playable piece or board cell");
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height / 2,
    { steps: 10 },
  );
  await page.mouse.up();
  await (
    await child()
  ).waitForFunction(
    () =>
      document.querySelectorAll('.board__cell[data-state="filled"]').length > 0,
  );
}
async function checkPocketAces({ page, frame, child }) {
  await frame.getByRole("button", { name: "NEW RUN", exact: true }).click();
  await frame.locator(".title-screen").waitFor({ state: "detached" });
  assert.ok((await frame.locator("button").count()) > 0);
  await frame.getByRole("button", { name: "DEAL ME IN!", exact: true }).click();
  await frame.getByRole("button", { name: /Skip ✕/ }).click();
  await frame.getByRole("button", { name: "BATTLE", exact: true }).click();
  // The hand continuously animates its tilt; use a physical pointer click on
  // the top card instead of waiting for Playwright's element-stability heuristic.
  await page.waitForTimeout(700);
  const card = await frame.locator(".hand-cards .pcard").last().boundingBox();
  assert.ok(card, "Pocket Aces did not deal a playable hand");
  await page.mouse.click(card.x + card.width / 2, card.y + card.height / 2);
  await (
    await child()
  ).waitForFunction(
    () => document.querySelectorAll(".hand-cards .pcard.selected").length === 1,
  );
  await frame.getByRole("button", { name: "DISCARD", exact: true }).click();
  await (
    await child()
  ).waitForFunction(
    () => document.querySelectorAll(".hand-cards .pcard.selected").length === 0,
  );
}
async function checkOrdinaryPuzzles({ page, frame }) {
  await frame.getByRole("button", { name: /^small$/i }).click();
  const board = frame.locator('[data-testid="puzzle-board"]');
  await board.waitFor();
  await page.waitForTimeout(500);
  const before = await board.innerHTML();
  // Numbered origins are the handles that can extend a line; empty cells
  // deliberately ignore a pointer-down.
  const origin = board
    .locator('div[dir="auto"]')
    .filter({ hasText: /^[2-9]$/ })
    .first();
  const originBox = await origin.boundingBox();
  const boardBox = await board.boundingBox();
  assert.ok(originBox && boardBox, "Ordinary Puzzles has no numbered origin");
  const x = originBox.x + originBox.width / 2,
    y = originBox.y + originBox.height / 2;
  const step = boardBox.width / 5;
  const targetX = x + step < boardBox.x + boardBox.width ? x + step : x - step;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(targetX, y, { steps: 8 });
  await page.waitForTimeout(150);
  assert.ok(
    (await board.innerHTML()) !== before,
    "Ordinary Puzzles ignored pointer input",
  );
  await page.mouse.up();
}
async function checkRush({ frame, child }) {
  await frame.locator("canvas").waitFor();
  await frame.locator("#randomButton").click();
  await (
    await child()
  ).waitForFunction(() => /^[A-Zox.]{36}\/\d+$/.test(location.hash.slice(1)));
  await frame.locator("#resetButton").click();
  assert.equal(await frame.locator("#numMoves").innerText(), "0");
  await frame.locator("#undoButton").click();
}

async function canvasImage({ page, frame }, probes = {}) {
  const box = await frame.locator("#canvas").boundingBox();
  assert.ok(
    box && box.width > 0 && box.height > 0,
    "Game canvas has no drawable size",
  );
  const png = await page.screenshot({ clip: box });
  // Read compositor output: WebGL's drawing buffer can be cleared before a
  // direct canvas read. Pixel probes use the fixed 1280x720 game viewport.
  return page.evaluate(
    async ({ bytes, probes }) => {
      const image = await createImageBitmap(
        new Blob([new Uint8Array(bytes)], { type: "image/png" }),
      );
      const canvas = document.createElement("canvas");
      canvas.width = 64;
      canvas.height = 36;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0, 64, 36);
      const pixels = ctx.getImageData(0, 0, 64, 36).data;
      const colors = new Set();
      for (let i = 0; i < pixels.length; i += 4)
        colors.add(
          `${pixels[i] >> 4},${pixels[i + 1] >> 4},${pixels[i + 2] >> 4}`,
        );
      const full = document.createElement("canvas");
      full.width = image.width;
      full.height = image.height;
      const fullCtx = full.getContext("2d");
      fullCtx.drawImage(image, 0, 0);
      const sx = image.width / 1280,
        sy = image.height / 720;
      const samples = (probes.points ?? []).map(([x, y]) =>
        Array.from(
          fullCtx.getImageData(Math.round(x * sx), Math.round(y * sy), 1, 1)
            .data,
        ).slice(0, 3),
      );
      const darkCounts = (probes.rects ?? []).map(([x, y, w, h]) => {
        const data = fullCtx.getImageData(
          Math.round(x * sx),
          Math.round(y * sy),
          Math.round(w * sx),
          Math.round(h * sy),
        ).data;
        let count = 0;
        for (let i = 0; i < data.length; i += 4)
          if (Math.max(data[i], data[i + 1], data[i + 2]) < 45) count++;
        return count;
      });
      image.close();
      return {
        colors: colors.size,
        signature: canvas.toDataURL(),
        samples,
        darkCounts,
      };
    },
    { bytes: Array.from(png), probes },
  );
}
async function renderedCanvas(args) {
  const image = await canvasImage(args);
  assert.ok(
    image.colors >= 8,
    `${args.id}: canvas contains no rendered game scene (${image.colors} colors)`,
  );
  return image.signature;
}
async function changedCanvas(args, before, action) {
  await action();
  const after = await renderedCanvas(args);
  assert.notEqual(
    after,
    before,
    `${args.id}: gameplay input did not change the rendered scene`,
  );
  return after;
}
async function engineReady(args) {
  const { id, page, frame, child, logs, waitFor } = args;
  await frame.locator("#canvas").waitFor();
  await waitFor(
    () =>
      logs.some((line) => /Godot Engine v/.test(line)) &&
      logs.some((line) =>
        /OpenGL.*(?:Renderer|Compatibility|WebGL)/.test(line),
      ),
    "Godot engine and renderer initialization",
  );
  const game = await child();
  await game.waitForFunction(() => {
    const loading = document.querySelector("#loading");
    if (loading && !loading.hidden) return false;
    return [
      "status-progress",
      "status-indeterminate",
      "status-notice",
      "status",
    ].every((id) => {
      const node = document.getElementById(id);
      return (
        !node ||
        getComputedStyle(node).display === "none" ||
        getComputedStyle(node).visibility === "hidden" ||
        node.getBoundingClientRect().height === 0
      );
    });
  });
  assert.equal(
    await game.evaluate(() => crossOriginIsolated),
    false,
    `${id}: unexpectedly relies on cross-origin isolation`,
  );
  await page.bringToFront();
  await frame.locator("#canvas").focus();
  await renderedCanvas(args);
}
async function press(page, key, settle = 300) {
  await page.keyboard.press(key);
  await page.waitForTimeout(settle);
}
async function readUserFile(child, file) {
  return child.evaluate(async (file) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("/userfs");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      if (!db.objectStoreNames.contains("FILE_DATA")) return null;
      return await new Promise((resolve, reject) => {
        const request = db
          .transaction("FILE_DATA", "readonly")
          .objectStore("FILE_DATA")
          .get(file);
        request.onsuccess = () =>
          resolve(
            request.result?.contents
              ? new TextDecoder().decode(request.result.contents)
              : null,
          );
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }, file);
}
async function checkRota(args) {
  await engineReady(args);
  await args.page.waitForTimeout(2000);
  for (let i = 0; i < 3; i++) await press(args.page, "x");
  await args.marker("Shared.save_slot: 0");
  await args.waitFor(
    () => args.logs.some((line) => line.includes("door_in = Spawn:")),
    "ROTA gameplay spawn",
  );
  const before = await renderedCanvas(args);
  await changedCanvas(args, before, async () => {
    await args.page.keyboard.down("ArrowRight");
    await press(args.page, "Space", 600);
    await args.page.keyboard.up("ArrowRight");
  });
}
async function checkTinyCrate(args) {
  await engineReady(args);
  await args.page.waitForTimeout(2000);
  await press(args.page, "x");
  await press(args.page, "x", 800);
  for (let i = 0; i < 9; i++) await press(args.page, "ArrowDown", 80);
  await press(args.page, "x", 1200);
  await args.waitFor(
    () => args.logs.some((line) => line.includes("map_rows:")),
    "Tiny Crate level selection",
  );
  await press(args.page, "x", 1000);
  const before = await renderedCanvas(args);
  await changedCanvas(args, before, async () => {
    await args.page.keyboard.down("ArrowRight");
    await args.page.waitForTimeout(1600);
    await args.page.keyboard.up("ArrowRight");
    await args.page.waitForTimeout(1000);
  });
  const game = await args.child();
  const deadline = Date.now() + 10000;
  let saved;
  do {
    saved = await readUserFile(game, "/userfs/save/0/box.save");
    if (saved?.includes("1-1")) break;
    await args.page.waitForTimeout(200);
  } while (Date.now() < deadline);
  assert.ok(
    saved && JSON.parse(saved).maps?.["1-1"]?.time >= 0,
    "Tiny Crate input did not finish and save the first level",
  );
}
async function tap(page, key, hold = 120, settle = 400) {
  await page.keyboard.down(key);
  try {
    await page.waitForTimeout(hold);
  } finally {
    await page.keyboard.up(key).catch(() => {});
  }
  await page.waitForTimeout(settle);
}
async function checkSuperTux(args) {
  await engineReady(args);
  await args.page.waitForTimeout(2000);
  await press(args.page, "Enter", 700);
  await press(args.page, "Enter", 1500);
  await press(args.page, "Escape", 1800);
  await press(args.page, "ArrowDown", 1800);
  await press(args.page, "Enter", 2500);
  // In level 1, Tux's dark sprite starts in the lower-left spawn. Right+Space
  // must move it horizontally into the next playfield region. Include airborne
  // and landed poses up to the ground: wall-clock input duration does not imply
  // a particular jump height when multiple browser loads share the CPU.
  const playerProbes = {
    rects: [
      [75, 395, 80, 55],
      [280, 180, 260, 268],
    ],
  };
  const spawnProbes = { points: [[200, 100]], rects: playerProbes.rects };
  const isLevel1Sky = ([r, g, b]) => r >= 130 && g >= 190 && b >= 230;
  const atSpawn = (img) =>
    img.darkCounts[0] > 150 && isLevel1Sky(img.samples[0]);
  let before = await canvasImage(args, spawnProbes);
  const spawnDeadline = Date.now() + 15000;
  while (!atSpawn(before) && Date.now() < spawnDeadline) {
    await args.page.waitForTimeout(300);
    before = await canvasImage(args, spawnProbes);
  }
  assert.ok(
    atSpawn(before),
    `SuperTux first level did not show Tux at spawn (dark=${before.darkCounts[0]}, sky=${JSON.stringify(before.samples[0])})`,
  );
  // Test Pause/Continue while Tux is safely at spawn (before moving toward enemies).
  await args.page.waitForTimeout(200);
  // PauseScreen.tscn has five button bands in a level. Restart/Abort are absent
  // in the world map. The focused Continue band is pale blue; the other four
  // are blue. Probe flat interior pixels, avoiding font/border antialiasing.
  const menuPoints = [
    [520, 295],
    [530, 295],
    [750, 295],
    [520, 306],
    [750, 306],
    [520, 341],
    [750, 341],
    [520, 385],
    [750, 385],
    [520, 430],
    [750, 430],
    [520, 476],
    [750, 476],
  ];
  const isMenu = (samples) =>
    samples.every((rgb, index) => {
      const expected = index < 5 ? [204, 235, 255] : [30, 160, 255];
      return rgb.every(
        (value, channel) => Math.abs(value - expected[channel]) <= 8,
      );
    });
  let lastSamples = [];
  const menuPresent = async () => {
    lastSamples = (await canvasImage(args, { points: menuPoints })).samples;
    return isMenu(lastSamples);
  };
  await tap(args.page, "Escape", 120, 300);
  let paused = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    paused = await menuPresent();
    if (paused) break;
    if (attempt === 0) {
      await tap(args.page, "Escape", 120, 300);
    } else {
      await args.page.waitForTimeout(300);
    }
  }
  assert.ok(
    paused,
    `SuperTux pause menu did not appear after Escape (samples=${JSON.stringify(lastSamples)})`,
  );
  await tap(args.page, "Enter", 120, 350);
  const resumeProbes = {
    points: [...menuPoints, [200, 100]],
    rects: playerProbes.rects,
  };
  let resumed = await canvasImage(args, resumeProbes);
  let stillPaused = isMenu(resumed.samples.slice(0, menuPoints.length));
  const resumeDeadline = Date.now() + 2500;
  while (stillPaused && Date.now() < resumeDeadline) {
    await args.page.waitForTimeout(250);
    resumed = await canvasImage(args, resumeProbes);
    stillPaused = isMenu(resumed.samples.slice(0, menuPoints.length));
  }
  assert.equal(
    stillPaused,
    false,
    "SuperTux Continue did not dismiss the pause menu",
  );
  if (resumed.darkCounts[0] > 150) before = resumed;
  const moved = (img) =>
    before.darkCounts[0] - img.darkCounts[0] > 100 &&
    img.darkCounts[1] - before.darkCounts[1] > 150;
  let played;
  for (let burst = 0; burst < 4; burst++) {
    await args.page.keyboard.down("ArrowRight");
    if (burst === 0) await args.page.keyboard.down("Space");
    try {
      await args.page.waitForTimeout(burst === 0 ? 500 : 350);
    } finally {
      await args.page.keyboard.up("Space").catch(() => {});
      await args.page.keyboard.up("ArrowRight").catch(() => {});
    }
    played = await canvasImage(args, playerProbes);
    if (moved(played)) break;
  }
  assert.ok(
    moved(played),
    `SuperTux movement did not move Tux horizontally away from spawn (spawn ${before.darkCounts[0]} -> ${played.darkCounts[0]}, destination ${before.darkCounts[1]} -> ${played.darkCounts[1]})`,
  );
  await renderedCanvas(args);
}
async function checkOpenhole(args) {
  await engineReady(args);
  await args.page.waitForTimeout(2000);
  await tap(args.page, "Enter", 150, 900); // Close the first-launch Help sheet.
  await args.page.mouse.click(360, 523); // Classic, in the fixed portrait viewport.
  await args.page.waitForTimeout(5500);
  const before = await renderedCanvas(args);
  await changedCanvas(args, before, async () => {
    await args.page.keyboard.down("ArrowRight");
    try {
      await args.page.waitForTimeout(900);
    } finally {
      await args.page.keyboard.up("ArrowRight").catch(() => {});
    }
    await tap(args.page, "Shift", 180, 500);
  });
  const game = await args.child();
  let save;
  for (let i = 0; i < 30; i++) {
    save = await readUserFile(
      game,
      "/userfs/godot/app_userdata/OpenHole/save.cfg",
    );
    if (save?.includes("shift_hint_done=true")) break;
    if (i === 5 || i === 12) {
      await args.frame.locator("#canvas").focus();
      await tap(args.page, "Shift", 180, 500);
    } else if (i === 18) {
      await args.page.mouse.click(360, 523);
      await args.page.waitForTimeout(4000);
      await args.page.keyboard.down("ArrowRight");
      try {
        await args.page.waitForTimeout(700);
      } finally {
        await args.page.keyboard.up("ArrowRight").catch(() => {});
      }
      await tap(args.page, "Shift", 180, 500);
    } else {
      await args.page.waitForTimeout(200);
    }
  }
  await tap(args.page, "Escape", 120, 400);
  assert.match(
    save ?? "",
    /shift_hint_done=true/,
    "OpenHole Shift gameplay input was not persisted",
  );
}
async function checkStitchfall(args) {
  await engineReady(args);
  await args.marker("STITCHFALL_INTRO_DONE");
  let start = args.logs.length;
  await args.page.mouse.click(310, 350);
  await args.marker("STITCHFALL_START 0", start);
  await args.frame.locator("#canvas").focus();
  await args.page.waitForTimeout(500);
  start = args.logs.length;
  await args.page.keyboard.press("w");
  await args.marker("STITCHFALL_JUMP", start);
  await args.page.keyboard.down("d");
  await args.page.waitForTimeout(650);
  await args.page.keyboard.up("d");
  start = args.logs.length;
  await args.page.keyboard.press("Shift");
  await args.marker("STITCHFALL_SHIFT", start);
  await renderedCanvas(args);
}
async function checkMah({ frame, child }) {
  await frame.locator("button.tutorial-btn-skip").click();
  await frame.locator(".overlay-newgame .preview").first().click();
  const tiles = frame.locator("app-board g.draw:not(.hidden)");
  await (
    await child()
  ).waitForFunction(
    () =>
      document.querySelectorAll("app-board g.draw:not(.hidden)").length === 144,
  );
  assert.equal(await tiles.count(), 144);
  await frame.locator("button:has(app-icon-hint)").click();
  const hinted = frame.locator("app-board g.draw.hinted:not(.hidden)");
  await (
    await child()
  ).waitForFunction(
    () =>
      document.querySelectorAll("app-board g.draw.hinted:not(.hidden)")
        .length === 2,
  );
  assert.equal(await hinted.count(), 2);
  await hinted.first().focus();
  await hinted.first().press("Enter");
  await hinted.last().focus();
  await hinted.last().press("Enter");
  await (
    await child()
  ).waitForFunction(
    () =>
      document.querySelectorAll("app-board g.draw:not(.hidden)").length === 142,
  );
  assert.equal(await tiles.count(), 142);
}
