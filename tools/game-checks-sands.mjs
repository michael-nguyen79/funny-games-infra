import assert from "node:assert/strict";
import { assertCanvasRendered } from "./render-check.mjs";

export async function checkShiftingSands({
  page,
  frame,
  child,
  trace,
  waitForAssets,
}) {
  const started = Date.now();
  let phase = "title";
  const report = async (key, edge) => {
    if (trace)
      trace({
        elapsedMs: Date.now() - started,
        phase,
        key,
        edge,
        state: await game.evaluate(() => ({
          opening: window.__spike.openingPhase(),
          talk: window.__spike.talk(),
          dock: window.__spike.dock().phase,
        })),
      });
  };
  let game = await child();
  await waitForSandsState(game, () => window.__spike?.title().up);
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
  const press = async (key, acknowledged, argument, timeout = 30000) => {
    await report(key, "before");
    await page.keyboard.down(key);
    try {
      await waitForSandsState(game, acknowledged, argument, timeout);
    } catch (error) {
      const last = await game.evaluate(() => ({
        title: window.__spike.title(),
        opening: window.__spike.openingPhase(),
        talk: window.__spike.talk(),
        dock: window.__spike.dock().phase,
        visit: window.__spike.visit(),
        menu: window.__spike.menuState(),
      }));
      throw new Error(
        `Shifting Sands ${phase}: ${key} was not acknowledged; last state ${JSON.stringify(last)}`,
        { cause: error },
      );
    } finally {
      await page.keyboard.up(key);
    }
    await report(key, "after");
  };
  await frames();
  await assertCanvasRendered(page, frame.locator("canvas").first());
  assert.deepEqual(await game.evaluate(() => window.__spike.title().rows), [
    "new",
  ]);
  await press("Enter", () => !window.__spike.title().up);
  await waitForSandsState(game, () => window.__spike.openingPhase());
  phase = "opening";
  // The original game ignores a skip during its first simulated second.
  await waitForSandsState(
    game,
    () =>
      !window.__spike.openingPhase() ||
      window.__spike.openingPhase().total >= 1,
  );
  for (let transition = 0; transition < 5; transition++) {
    const opening = await game.evaluate(() => window.__spike.openingPhase());
    if (!opening) break;
    if (opening.phase === "trash" && !opening.switched) {
      // This is real world construction behind the dust, not an input failure.
      await waitForSandsState(
        game,
        () =>
          !window.__spike.openingPhase() ||
          window.__spike.openingPhase().switched,
      );
    }
    await press(
      "Backspace",
      (previous) =>
        !window.__spike.openingPhase() ||
        window.__spike.openingPhase().phase !== previous,
      opening.phase,
      // Skipping can synchronously construct the next complete rendered world.
      // Its next RAF acknowledgment needs the same budget as initial startup,
      // rather than the short budget for an ordinary dialogue/menu input.
      180000,
    );
  }
  assert.equal(
    await game.evaluate(() => window.__spike.openingPhase()),
    undefined,
    "Shifting Sands opening did not complete its finite phases",
  );
  const finishTalk = async () =>
    finishSandsConversation({
      readTalk: () => game.evaluate(() => window.__spike.talk()),
      press: (key, previous) =>
        press(
          key,
          (before) => {
            const now = window.__spike.talk();
            return (
              JSON.stringify(now && [now.node, now.line, now.phase]) !== before
            );
          },
          JSON.stringify([previous.node, previous.line, previous.phase]),
        ),
    });
  await waitForSandsState(game, () => window.__spike.talk()?.up);
  phase = "mayor";
  await finishTalk();
  phase = "village";
  await waitForSandsState(game, () => window.__spike.visit().dialUp);
  for (let i = 0; i < 30; i++) {
    const visit = await game.evaluate(() => window.__spike.visit());
    if (visit.focus === "undock") break;
    await press(
      "ArrowDown",
      (previous) => window.__spike.visit().focus !== previous,
      visit.focus,
    );
  }
  assert.equal(
    await game.evaluate(() => window.__spike.visit().focus),
    "undock",
  );
  await press(
    "Enter",
    () => window.__spike.talk() || window.__spike.dock().phase !== "docked",
  );
  phase = "sailTips";
  await finishTalk();
  phase = "undocking";
  if (
    await game.evaluate(() =>
      ["docking", "docked", "undocking", "waiting"].includes(
        window.__spike.dock().phase,
      ),
    )
  ) {
    await press(
      "Backspace",
      () =>
        !["docking", "docked", "undocking", "waiting"].includes(
          window.__spike.dock().phase,
        ),
    );
  }
  const before = await game.evaluate(() => window.__spike.sim());
  await page.keyboard.down("ArrowUp");
  try {
    await waitForSandsState(
      game,
      ({ x, z }) => {
        const s = window.__spike.sim();
        return Math.hypot(s.x - x, s.z - z) > 5;
      },
      before,
    );
    const heading = await game.evaluate(() => window.__spike.sim().heading);
    await page.keyboard.down("ArrowRight");
    try {
      await waitForSandsState(
        game,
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
  phase = "settings";
  await press(
    "p",
    () =>
      JSON.parse(sessionStorage.getItem("shifting-sands:ui:v1") || "null")
        ?.s === "pause",
  );
  for (let i = 0; i < 6; i++) {
    const menu = await game.evaluate(() => window.__spike.menuState());
    if (menu.rows.includes("invert")) break;
    await press(
      "Tab",
      (previous) => window.__spike.menuState().tab !== previous,
      menu.tab,
    );
  }
  await waitForSandsState(game, () =>
    window.__spike.menuState().rows.includes("invert"),
  );
  for (let i = 0; i < 10; i++) {
    const m = await game.evaluate(() => window.__spike.menuState());
    if (m.rows[m.sel] === "invert") break;
    await press(
      "ArrowDown",
      (previous) => window.__spike.menuState().sel !== previous,
      m.sel,
    );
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
  await press(
    "Enter",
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
  await waitForSandsState(game, () => window.__spike?.title().up);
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
  phase = "resume";
  await press("Enter", () => !window.__spike.title().up);
  assert.equal(
    await game.evaluate(() => !!window.__spike.openingPhase()),
    false,
    "Resume replayed New game",
  );
}

// A dialogue advances only through real user actions. Each action must be
// acknowledged before another edge is sent; prior phases consume no budget here.
export async function finishSandsConversation({ readTalk, press }) {
  const signature = (talk) =>
    JSON.stringify(talk && [talk.node, talk.line, talk.phase]);
  for (let action = 0; action < 32; action++) {
    const before = await readTalk();
    if (!before) return;
    const key = before.phase === "typing" ? "Backspace" : "Enter";
    await press(key, before);
    const after = await readTalk();
    assert.notEqual(
      signature(after),
      signature(before),
      `Shifting Sands ${key} did not advance conversation: ${JSON.stringify(after)}`,
    );
  }
  assert.fail(
    `Shifting Sands conversation exceeded 32 acknowledged actions: ${JSON.stringify(await readTalk())}`,
  );
}

// Logic may complete before the renderer presents its next animation frame.
export function waitForSandsState(frame, predicate, argument, timeout) {
  return frame.waitForFunction(predicate, argument, { timeout, polling: 50 });
}
