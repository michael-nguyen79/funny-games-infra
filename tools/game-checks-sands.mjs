import assert from "node:assert/strict";
import { observeAssetRequests } from "./asset-idle.mjs";
import { assertCanvasRendered } from "./render-check.mjs";

export async function checkShiftingSands({ page, frame, child }) {
  const waitForAssets = observeAssetRequests(page);
  let game = await child();
  await game.waitForFunction(() => window.__spike?.title().up);
  // portalDocument uses upstream's title/quality URL options to undo webdriver's
  // title skip and fit software WebGL. Neither option changes simulation state.
  await frame.locator("body").click({ position: { x: 8, y: 8 } });
  const frames = async () =>
    game.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
  const press = async (key) => {
    await page.keyboard.down(key);
    try {
      await frames();
    } finally {
      await page.keyboard.up(key);
    }
    await frames();
  };
  await frames();
  await assertCanvasRendered(page, frame.locator("canvas").first());
  assert.deepEqual(await game.evaluate(() => window.__spike.title().rows), [
    "new",
  ]);
  await press("Enter");
  await game.waitForFunction(
    () => !window.__spike.title().up && window.__spike.openingPhase(),
  );
  const deadline = Date.now() + 150000;
  while (await game.evaluate(() => !!window.__spike.openingPhase())) {
    assert.ok(
      Date.now() < deadline,
      "Shifting Sands opening never reached the mayor",
    );
    await press("Backspace");
  }
  const finishTalk = async () => {
    while (await game.evaluate(() => !!window.__spike.talk())) {
      assert.ok(
        Date.now() < deadline,
        "Shifting Sands conversation ignored player input",
      );
      await press("Enter");
    }
  };
  await game.waitForFunction(() => window.__spike.talk()?.up);
  await finishTalk();
  await game.waitForFunction(() => window.__spike.visit().dialUp);
  for (let i = 0; i < 30; i++) {
    const visit = await game.evaluate(() => window.__spike.visit());
    if (visit.focus === "undock") break;
    await press("ArrowDown");
  }
  assert.equal(
    await game.evaluate(() => window.__spike.visit().focus),
    "undock",
  );
  // Village choices use a real held confirmation, followed by the first-sail tips.
  await page.keyboard.down("Enter");
  try {
    await game.waitForFunction(
      () => window.__spike.talk() || window.__spike.dock().phase !== "docked",
    );
  } finally {
    await page.keyboard.up("Enter");
  }
  await frames();
  await finishTalk();
  while (
    await game.evaluate(() =>
      ["docking", "docked", "undocking", "waiting"].includes(
        window.__spike.dock().phase,
      ),
    )
  ) {
    assert.ok(Date.now() < deadline, "Shifting Sands failed to leave the dock");
    await press("Backspace");
  }
  const before = await game.evaluate(() => window.__spike.sim());
  await page.keyboard.down("ArrowUp");
  try {
    await game.waitForFunction(({ x, z }) => {
      const s = window.__spike.sim();
      return Math.hypot(s.x - x, s.z - z) > 5;
    }, before);
    const heading = await game.evaluate(() => window.__spike.sim().heading);
    await page.keyboard.down("ArrowRight");
    try {
      await game.waitForFunction(
        (start) => Math.abs(window.__spike.sim().heading - start) > 0.04,
        heading,
      );
    } finally {
      await page.keyboard.up("ArrowRight");
    }
  } finally {
    await page.keyboard.up("ArrowUp");
  }
  await assertCanvasRendered(page, frame.locator("canvas").first());
  await press("p");
  await game.waitForFunction(
    () =>
      JSON.parse(sessionStorage.getItem("shifting-sands:ui:v1") || "null")
        ?.s === "pause",
  );
  for (
    let i = 0;
    i < 6 &&
    !(await game.evaluate(() =>
      window.__spike.menuState().rows.includes("invert"),
    ));
    i++
  )
    await press("Tab");
  await game.waitForFunction(() =>
    window.__spike.menuState().rows.includes("invert"),
  );
  for (let i = 0; i < 10; i++) {
    const m = await game.evaluate(() => window.__spike.menuState());
    if (m.rows[m.sel] === "invert") break;
    await press("ArrowDown");
  }
  assert.equal(
    await game.evaluate(() => {
      const m = window.__spike.menuState();
      return m.rows[m.sel];
    }),
    "invert",
  );
  const previousSettings = await game.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("shift.settings.v1") || "{}");
    // Upstream defaults when no settings have been saved yet.
    return { invertY: saved.invertY ?? true, quality: saved.quality ?? "auto" };
  });
  await press("Enter");
  await game.waitForFunction(
    (previous) =>
      JSON.parse(localStorage.getItem("shift.settings.v1") || "null")
        ?.invertY === !previous,
    previousSettings.invertY,
  );
  const saved = await game.evaluate(() => ({
    settings: JSON.parse(localStorage.getItem("shift.settings.v1")),
    run: JSON.parse(localStorage.getItem("shifting-sands:run:v1:seed1")),
  }));
  assert.equal(
    saved.settings.quality,
    previousSettings.quality,
    "Software-renderer URL quality leaked into saved preferences",
  );
  assert.ok(
    saved.run && Math.hypot(saved.run.x - before.x, saved.run.z - before.z) > 3,
    "Shifting Sands did not save the player-steered ship",
  );
  await waitForAssets({ timeoutMs: 30000 });
  await game.goto(game.url(), { waitUntil: "domcontentloaded" });
  game = await child();
  await game.waitForFunction(() => window.__spike?.title().up);
  assert.equal(
    await game.evaluate(() => window.__spike.title().returning),
    true,
  );
  assert.equal(
    await game.evaluate(
      () => JSON.parse(localStorage.getItem("shift.settings.v1")).invertY,
    ),
    saved.settings.invertY,
  );
  const restored = await game.evaluate(() => window.__spike.sim());
  assert.ok(
    Math.hypot(restored.x - saved.run.x, restored.z - saved.run.z) < 2,
    "Shifting Sands lost the saved ship position on reload",
  );
  await press("Enter");
  await game.waitForFunction(() => !window.__spike.title().up);
  assert.equal(
    await game.evaluate(() => !!window.__spike.openingPhase()),
    false,
    "Resume replayed New game",
  );
}
