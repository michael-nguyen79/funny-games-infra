import assert from "node:assert/strict";
import { assertCanvasRendered } from "./render-check.mjs";

async function savedRules(game) {
  return game.evaluate(async () => {
    const databases = await indexedDB.databases();
    if (!databases.some((database) => database.name === "/home/terminaltanks"))
      return null;
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open("/home/terminaltanks");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction("FILE_DATA", "readonly");
        const request = transaction
          .objectStore("FILE_DATA")
          .get("/home/terminaltanks/.config/terminaltanks/save.json");
        request.onsuccess = () => {
          const bytes = request.result?.contents;
          resolve(
            bytes
              ? JSON.parse(new TextDecoder().decode(bytes)).settings?.rules
              : null,
          );
        };
        request.onerror = () => reject(request.error);
      });
    } finally {
      database.close();
    }
  });
}

export async function checkTerminalTanks({ page, frame, child }) {
  let game = await child();
  await game.waitForFunction(
    () => document.querySelector("#chip").textContent === "ONLINE",
  );
  await frame.locator("#loader").waitFor({ state: "hidden" });
  const press = async (key) => {
    await frame.locator("#terminal textarea").focus();
    await page.keyboard.press(key);
    // Scene changes animate; an input during the transition is intentionally
    // ignored by the original game.
    await page.waitForTimeout(1200);
  };
  const scene = (name) =>
    game.waitForFunction((expected) => window.__gs?.raw === expected, name);
  const reach = async (key, pattern, nextScene) => {
    const matches = (source) =>
      new RegExp(source, "m").test(window.__term.plain());
    for (let attempt = 0; attempt < 10; attempt++) {
      if (await game.evaluate(matches, pattern)) return;
      // Once Enter has changed scenes, wait for that scene's rendered text.
      // Repeating Enter here could confirm the new screen before it is painted.
      if (
        nextScene &&
        (await game.evaluate((name) => window.__gs?.raw === name, nextScene))
      ) {
        await game.waitForFunction(matches, pattern);
        return;
      }
      await press(key);
    }
    assert.fail(`TerminalTanks did not reach visible screen ${pattern}`);
  };
  const openTwoPlayerRules = async () => {
    await game.waitForFunction(() =>
      ["BootScene", "TitleScene"].includes(window.__gs?.raw),
    );
    if (await game.evaluate(() => window.__gs.raw === "BootScene"))
      await press("Enter");
    await scene("TitleScene");
    await assertCanvasRendered(page, frame.locator(".ct-canvas"));
    await reach("Enter", "SELECT MISSION", "MenuScene");
    await reach("ArrowDown", "^.*▶.*TWO PLAYER");
    await reach("Enter", "TWO PLAYER RULES", "RulesScene");
  };
  await openTwoPlayerRules();
  // Read the selected row itself: the game ignores keys during fades, and a
  // scene name can become visible before its fade-in accepts input.
  await reach("ArrowUp", "^.*SPECIAL ATTACK.*◄");
  const specialBefore = await game.evaluate(() =>
    window.__term
      .plain()
      .split("\n")
      .find((row) => row.includes("SPECIAL ATTACK"))
      ?.includes("ON"),
  );
  await reach(
    "ArrowRight",
    `^.*SPECIAL ATTACK.*${specialBefore ? "OFF" : "ON"}`,
  );
  const special = specialBefore ? "0" : "1";
  await reach("Enter", "PLAYER 1 SETUP", "SetupScene");
  await reach("Enter", "PLAYER 2 SETUP");
  await reach("Enter", "PLAYER 1: CHOOSE", "RPSScene");
  await scene("RPSScene");
  // Different local hands avoid AI and random RPS outcomes.
  await reach("Enter", "PLAYER 2: CHOOSE");
  await reach("ArrowRight", "▶ PAPER");
  await press("Enter");
  await game.waitForFunction(() =>
    window.__term.plain().includes("CHOOSE WHO SHOOTS FIRST"),
  );
  await reach("Enter", "PLAYER [12] TURN\\s+AIMING", "BattleScene");
  await game.waitForFunction(() =>
    /^battle:[01]:1:/.test(window.__gs?.raw || ""),
  );
  const hud = () =>
    game.evaluate(() => {
      const text = window.__term.plain();
      return {
        angle: text.match(/ANGLE\s+(\d+)°/)?.[1],
        power: text.match(/POWER[^\n]*?\b(\d+)%/)?.[1],
        pilot: text.match(/PLAYER ([12]) TURN\s+AIMING/)?.[1],
      };
    });
  const before = await hud();
  assert.ok(
    before.angle && before.power && before.pilot,
    "TerminalTanks battle HUD is missing",
  );
  await press("ArrowRight");
  await press("ArrowUp");
  const aimed = await hud();
  assert.notEqual(
    aimed.angle,
    before.angle,
    "TerminalTanks ignored aiming input",
  );
  assert.notEqual(
    aimed.power,
    before.power,
    "TerminalTanks ignored power input",
  );
  await press("Space");
  await game.waitForFunction((pilot) => {
    const text = window.__term.plain();
    const next = text.match(/PLAYER ([12]) TURN\s+AIMING/)?.[1];
    return (
      next && next !== pilot && /^battle:[01]:1:/.test(window.__gs?.raw || "")
    );
  }, before.pilot);
  await assertCanvasRendered(page, frame.locator(".ct-canvas"));
  await frame.locator("#b-sound").click();
  await frame.locator("#s-test").click();
  assert.match(await frame.locator("#sound-kv").innerText(), /Playing/);
  await page.keyboard.press("Escape");
  await frame.locator("#b-save").click();
  await game.waitForFunction(() =>
    document.querySelector("#save-kv").textContent.includes("IndexedDB"),
  );
  await page.waitForTimeout(2000);
  const rules = await savedRules(game);
  assert.equal(
    rules?.split(",")[7],
    special,
    "TerminalTanks did not persist the changed match rules",
  );
  await game.goto(game.url(), { waitUntil: "domcontentloaded" });
  game = await child();
  await game.waitForFunction(
    () => document.querySelector("#chip").textContent === "ONLINE",
  );
  await frame.locator("#loader").waitFor({ state: "hidden" });
  await openTwoPlayerRules();
  const restored = await game.evaluate(() =>
    window.__term
      .plain()
      .split("\n")
      .find((row) => row.includes("SPECIAL ATTACK")),
  );
  assert.ok(
    restored?.includes(special === "1" ? "ON" : "OFF"),
    "TerminalTanks lost match rules after reload",
  );
  assert.equal(await savedRules(game), rules);
}
