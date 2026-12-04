import assert from "node:assert/strict";

// Use only real menu/class/map/card inputs. Reading the shipped game state
// selects a regular card, avoiding optional special-card choice dialogs.
export async function checkDungeonScoundrel({ frame, child, waitForAssets }) {
  let game = await child();
  const menuReady = (selector) =>
    game.waitForFunction(
      (button) =>
        window.game &&
        typeof document.querySelector(button)?.onclick === "function",
      selector,
    );
  await frame.locator("#btnStartClassic").waitFor();
  assert.equal(await frame.locator("#btnGoogleLogin").isDisabled(), true);
  assert.equal(
    await frame.locator("#btnWelcomeLeaderboard").isDisabled(),
    true,
  );
  const start = async (mode) => {
    const selector =
      mode === "classic" ? "#btnStartClassic" : "#btnStartAdventure";
    // The HTML button is visible while the ES module is still downloading.
    // Wait for the shipped game and its real handler before the one menu click.
    await menuReady(selector);
    await frame.locator(selector).click();
    await frame.locator("#playerNameInput").fill("R2Guest");
    await frame
      .locator('#difficultySelector [data-difficulty="normal"]')
      .click();
    await frame.locator("#btnStartGameModal").click();
    await frame.locator('.class-card[data-class="scoundrel"]').click();
    await frame.locator("#btnConfirmClass").click();
  };
  const playCard = async () => {
    await game.waitForFunction(
      () => document.querySelectorAll("#room .card").length === 4,
    );
    const index = await game.evaluate(() =>
      window.game.room.findIndex((card) => !card.special),
    );
    assert.ok(index >= 0, "DungeonScoundrel dealt no regular playable card");
    const before = await game.evaluate(() => JSON.stringify(window.game.stats));
    await frame.locator("#room .card").nth(index).click();
    await game.waitForFunction(
      () => document.querySelectorAll("#room .card").length === 3,
    );
    assert.notEqual(
      await game.evaluate(() => JSON.stringify(window.game.stats)),
      before,
      "DungeonScoundrel ignored the card action",
    );
  };
  await start("classic");
  await frame.locator("#btnDrawRoom").click();
  await playCard();
  await frame.locator("#btnTopGiveUp").click();
  await frame.locator("#btnConfirmGiveUp").click();
  await frame.locator("#btnPlayAgain").waitFor();
  const progress = await game.evaluate(() =>
    localStorage.getItem("scoundrel_lifetime_stats"),
  );
  const stats = JSON.parse(progress);
  assert.ok(
    ["monstersSlain", "weaponsEquipped", "potionsUsed"].some(
      (key) => stats[key] > 0,
    ),
    "DungeonScoundrel failed to save played-run progression",
  );
  await waitForAssets({ timeoutMs: 30000 });
  await game.goto(game.url(), { waitUntil: "domcontentloaded" });
  game = await child();
  await frame.locator("#btnStartAdventure").waitFor();
  assert.equal(
    await game.evaluate(() => localStorage.getItem("scoundrel_lifetime_stats")),
    progress,
    "DungeonScoundrel lost progression on reload",
  );
  assert.equal(
    await game.evaluate(() =>
      localStorage.getItem("dungeon_scoundrel_played_before"),
    ),
    "true",
  );
  await start("adventure");
  // Fresh users see a real introduction; later checks may reuse saved origin data.
  const intro = frame.locator("#advIntroBtn");
  await game.waitForFunction(
    () =>
      document.querySelector("#advIntroBtn") ||
      localStorage.getItem("dungeon_scoundrel_adventure_intro_seen"),
  );
  if (await intro.count()) await intro.click();
  await frame.locator(".adv-node.adv-reachable").first().click();
  await playCard();
  assert.equal(await game.evaluate(() => window.game.mode), "adventure");
  // Adventure's idle art prefetch can still have response bodies in flight
  // after card input completes. Drain them before intentionally unloading it.
  await waitForAssets({ timeoutMs: 30000 });
  await game.goto(game.url(), { waitUntil: "domcontentloaded" });
  game = await child();
  await frame.locator("#btnStartClassic").waitFor();
  await menuReady("#btnStartClassic");
  assert.equal(
    await game.evaluate(() => localStorage.getItem("scoundrel_lifetime_stats")),
    progress,
  );
  assert.equal(
    await game.evaluate(() =>
      localStorage.getItem("dungeon_scoundrel_adventure_intro_seen"),
    ),
    "1",
    "DungeonScoundrel lost the introduction preference",
  );
  assert.equal(await game.evaluate(() => window.currentUser), null);
  assert.equal(
    await game.evaluate(() => typeof window.loadFirebase),
    "undefined",
  );
}
