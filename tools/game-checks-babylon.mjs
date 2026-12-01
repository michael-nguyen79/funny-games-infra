import assert from "node:assert/strict";

/** Exercise Furnace Choir's production UI and input through its existing metrics bridge. */
export async function checkBabylon({ page, frame, child }) {
  const game = await child();
  await game.waitForFunction(
    () => window.__ORYN__?.ready && window.__ORYN__.metrics.state === "title",
  );
  await frame
    .getByRole("heading", { name: "Furnace Choir", exact: true })
    .waitFor();
  const initial = await game.evaluate(() => window.__ORYN__);
  assert.ok(
    initial.frame >= 2,
    "Furnace Choir has not rendered its ready frames",
  );
  assert.deepEqual(initial.errors, [], "Furnace Choir startup errors");
  assert.ok(initial.metrics.foes > 0, "Furnace Choir level has no enemies");
  assert.ok(initial.metrics.player, "Furnace Choir player metrics are missing");

  await frame.getByRole("button", { name: "Play", exact: true }).click();
  await game.waitForFunction(() => window.__ORYN__.metrics.state === "playing");
  await frame.locator("#game").focus();
  const before = await game.evaluate(() => ({
    ...window.__ORYN__.metrics.player,
  }));
  try {
    await page.keyboard.down("w");
    await game.waitForFunction((start) => {
      const player = window.__ORYN__.metrics.player;
      return Math.hypot(player.x - start.x, player.z - start.z) > 0.5;
    }, before);
  } finally {
    await page.keyboard.up("w");
  }
  const moved = await game.evaluate(() => ({
    ...window.__ORYN__.metrics.player,
  }));
  assert.ok(
    Math.hypot(moved.x - before.x, moved.z - before.z) > 0.5,
    "Furnace Choir movement input did not move the player",
  );
  assert.equal(moved.weapon, "rivet", "Furnace Choir starting weapon changed");
  try {
    await page.keyboard.down("f");
    await game.waitForFunction(
      () => window.__ORYN__.metrics.player.heat > 0.02,
    );
  } finally {
    await page.keyboard.up("f");
  }

  await page.keyboard.press("p");
  await game.waitForFunction(() => window.__ORYN__.metrics.state === "paused");
  await frame.getByRole("heading", { name: "Paused", exact: true }).waitFor();
  await frame.getByRole("button", { name: "Continue", exact: true }).click();
  await game.waitForFunction(() => window.__ORYN__.metrics.state === "playing");
  const finished = await game.evaluate(() => window.__ORYN__);
  assert.ok(
    finished.frame > initial.frame,
    "Furnace Choir render loop stopped",
  );
  assert.ok(
    finished.metrics.health > 0,
    "Furnace Choir player died during smoke test",
  );
  assert.deepEqual(finished.errors, [], "Furnace Choir gameplay errors");
}
