import assert from "node:assert/strict";

export async function checkJunction({ page, frame, child }) {
  await frame.locator("#play-daily").click();
  await frame.locator("#hud").waitFor();
  const game = await child();
  // The first teaching round has one vehicle. Read the shipped canvas to find
  // its colored body outside the two matching garages, then draw its path using
  // real pointer input. This works for every daily seed without a debug bridge.
  await page.waitForTimeout(3500);
  const found = await game.waitForFunction(() => {
    const canvas = document.querySelector("#field");
    const slot = document.querySelector("#field-slot").getBoundingClientRect();
    const ratio = canvas.width / canvas.clientWidth;
    const aspect = Math.max(0.45, Math.min(2.1, slot.width / slot.height));
    const width = Math.sqrt(16000 * aspect);
    const height = Math.sqrt(16000 / aspect);
    const scale = Math.min(slot.width / width, slot.height / height);
    const ox = slot.x + (slot.width - width * scale) / 2;
    const oy = slot.y + (slot.height - height * scale) / 2;
    const bays = [
      [0.27, 0.32],
      [0.73, 0.68],
    ].map(([u, v]) => ({
      x: ox + u * width * scale,
      y: oy + v * height * scale,
    }));
    const pixels = canvas
      .getContext("2d")
      .getImageData(0, 0, canvas.width, canvas.height).data;
    let best;
    for (const [color, [red, green, blue]] of [
      [212, 73, 26],
      [42, 92, 143],
    ].entries()) {
      const remaining = new Set();
      for (
        let y = Math.max(0, Math.floor(oy * ratio));
        y < Math.min(canvas.height, (oy + height * scale) * ratio);
        y++
      ) {
        for (
          let x = Math.max(0, Math.floor(ox * ratio));
          x < Math.min(canvas.width, (ox + width * scale) * ratio);
          x++
        ) {
          if (
            bays.some(
              (bay) =>
                Math.abs(x / ratio - bay.x) < 11 * scale &&
                Math.abs(y / ratio - bay.y) < 11 * scale,
            )
          )
            continue;
          const offset = (y * canvas.width + x) * 4;
          if (
            pixels[offset] === red &&
            pixels[offset + 1] === green &&
            pixels[offset + 2] === blue
          )
            remaining.add(y * canvas.width + x);
        }
      }
      while (remaining.size) {
        const first = remaining.values().next().value;
        const queue = [first];
        remaining.delete(first);
        let sx = 0,
          sy = 0;
        for (let n = 0; n < queue.length; n++) {
          const pixel = queue[n];
          sx += pixel % canvas.width;
          sy += Math.floor(pixel / canvas.width);
          for (const neighbor of [
            pixel - 1,
            pixel + 1,
            pixel - canvas.width,
            pixel + canvas.width,
          ]) {
            if (remaining.delete(neighbor)) queue.push(neighbor);
          }
        }
        if (!best || queue.length > best.count)
          best = {
            x: sx / queue.length / ratio,
            y: sy / queue.length / ratio,
            count: queue.length,
            bay: bays[color],
          };
      }
    }
    return best?.count > 50 ? best : false;
  });
  const route = await found.jsonValue();
  await found.dispose();
  await page.mouse.move(route.x, route.y);
  await page.mouse.down();
  await page.mouse.move(route.bay.x, route.bay.y, { steps: 35 });
  await page.mouse.up();
  await game.waitForFunction(
    () => Number(document.querySelector("#score").textContent) >= 1,
  );
  assert.equal(
    await game.evaluate(() => localStorage.getItem("junction.taught")),
    "1",
    "Junction did not deliver the player-routed car and persist the lesson",
  );
}

export async function checkRookie({ page, frame, child }) {
  const game = await child();
  await frame.getByRole("button", { name: "Oval", exact: true }).click();
  await game.waitForFunction(() => document.body.dataset.phase === "learn");
  await frame.locator('[data-speed="0"]').click();
  await game.waitForFunction(
    () => Number(document.querySelector("#gen").textContent) > 1,
  );
  // The race button becomes available only after the locally trained network
  // has driven three consecutive laps, so this verifies actual game progress.
  await game.waitForFunction(() => !document.querySelector("#race").disabled);
  assert.match(await frame.locator("#status").innerText(), /Best lap/);
  await frame.locator("#race").click();
  await game.waitForFunction(() => document.body.dataset.phase === "race");
  await game.waitForFunction(() => document.querySelector("#count").hidden);
  await page.keyboard.down("ArrowRight");
  try {
    await game.waitForFunction(() =>
      document.querySelector(".steer-right").classList.contains("down"),
    );
    await page.waitForTimeout(600);
  } finally {
    await page.keyboard.up("ArrowRight");
  }
  await game.waitForFunction(
    () => !document.querySelector(".steer-right").classList.contains("down"),
  );
  await frame.locator("#race-quit").click();
  await game.waitForFunction(() => document.body.dataset.phase === "learn");
  assert.equal(
    await frame.locator("#race").isEnabled(),
    true,
    "Rookie lost its trained driver after returning from the race",
  );
}
