import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";

const gameId = "5F084A0BCE06B710";
const database = "/sandbox";

function completedFirstLevel(bytes) {
  if (!bytes) return false;
  const save = JSON.parse(inflateSync(Uint8Array.from(bytes)).toString("utf8"));
  return save.gc?.[gameId]?.s?.["0"] === -1;
}

async function waitForCompletion(game, page, persisted = false) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const bytes = await game.evaluate(
      async ({ persisted, database }) => {
        if (!persisted) {
          try {
            return Array.from(FS.readFile("/sandbox/db"));
          } catch {
            return null;
          }
        }
        if (
          !(await indexedDB.databases()).some(
            (entry) => entry.name === database,
          )
        )
          return null;
        return new Promise((resolve, reject) => {
          const request = indexedDB.open(database, 21);
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const transaction = db.transaction("FILE_DATA", "readonly");
            const file = transaction
              .objectStore("FILE_DATA")
              .get("/sandbox/db");
            file.onsuccess = () =>
              resolve(
                file.result?.contents ? Array.from(file.result.contents) : null,
              );
            file.onerror = () => reject(file.error);
            transaction.oncomplete = () => db.close();
          };
        });
      },
      { persisted, database },
    );
    if (completedFirstLevel(bytes)) return;
    await page.waitForTimeout(100);
  }
  assert.fail(
    `Drive Mad did not ${persisted ? "persist" : "complete"} level 1 through driving input`,
  );
}

/** Win the first level through real controls, then verify the menu and saved progress. */
export async function checkDriveMad({ page, frame, child }) {
  const game = await child();
  const ready = () =>
    game.waitForFunction(
      () =>
        window.Module?.asm &&
        window.postRunDone &&
        Module._get_app_inited() === 1 &&
        window.gameStarted,
    );
  const menu = frame.frameLocator("#webview_content iframe.webview");
  const renderedFrames = async (count) => {
    const before = await game.evaluate(
      () => Browser.mainLoop.currentFrameNumber,
    );
    await game.waitForFunction(
      ({ before, count }) =>
        Browser.mainLoop.currentFrameNumber >= before + count,
      { before, count },
    );
  };
  const canvasClick = async (x, y) => {
    const bounds = await frame.locator("#canvas").boundingBox();
    assert.ok(bounds, "Drive Mad canvas is missing");
    await frame.locator("#canvas").click({
      position: { x: (x / 1280) * bounds.width, y: (y / 720) * bounds.height },
    });
  };
  const openMenu = async (playing = true) => {
    // Pause and Menu are painted in the native canvas, without DOM buttons.
    if (playing) await canvasClick(60, 60);
    await renderedFrames(45);
    await canvasClick(322, 640);
    await menu.getByRole("heading", { name: "Menu", exact: true }).waitFor();
    await menu.locator("#gradient_0").waitFor();
  };
  await ready();
  await renderedFrames(20);
  assert.equal(
    await game.evaluate(() => FS.lookupPath("/sandbox").node.mount.mountpoint),
    database,
  );
  await frame.locator("#canvas").click();
  await openMenu();
  assert.match(
    await menu.locator("#gradient_1").getAttribute("class"),
    /\blocked\b/,
  );
  await menu.locator("#gradient_0").click();
  await frame.locator("#webview_content").waitFor({ state: "hidden" });
  await frame.locator("#canvas").click();
  try {
    await page.keyboard.down("ArrowRight");
    await waitForCompletion(game, page);
  } finally {
    await page.keyboard.up("ArrowRight");
  }
  await waitForCompletion(game, page, true);
  await openMenu(false);
  assert.match(
    await menu.locator("#gradient_1").getAttribute("class"),
    /\bunlocked\b/,
  );
  assert.match(await menu.locator("#gradient_1").textContent(), /Back Up/);
  await menu.locator("#gradient_1").click();
  await frame.locator("#webview_content").waitFor({ state: "hidden" });

  await game.goto(game.url(), { waitUntil: "domcontentloaded" });
  await ready();
  await renderedFrames(20);
  assert.equal(
    await game.evaluate(() => FS.lookupPath("/sandbox").node.mount.mountpoint),
    database,
  );
  await frame.locator("#canvas").click();
  await openMenu();
  assert.match(
    await menu.locator("#gradient_1").getAttribute("class"),
    /\bunlocked\b/,
  );
  await menu.locator("#gradient_1").click();
  await frame.locator("#webview_content").waitFor({ state: "hidden" });
}
