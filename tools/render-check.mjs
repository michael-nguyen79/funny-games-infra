import assert from "node:assert/strict";

// WebGL may clear its drawing buffer before readPixels. Inspect what the player
// sees in the compositor, while rejecting a hidden canvas/ancestor explicitly.
export async function assertCanvasRendered(
  page,
  canvas,
  { minColors = 8 } = {},
) {
  const box = await canvas.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, "Canvas is not visible");
  assert.equal(
    await canvas.evaluate((element) => {
      for (let node = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          Number(style.opacity) === 0
        )
          return false;
      }
      return true;
    }),
    true,
    "Canvas or its ancestor is not visible",
  );
  const bytes = await page.screenshot({ clip: box });
  const colors = await page.evaluate(
    async (bytes) => {
      const image = await createImageBitmap(
        new Blob([new Uint8Array(bytes)], { type: "image/png" }),
      );
      try {
        const surface = document.createElement("canvas");
        surface.width = 64;
        surface.height = 36;
        const ctx = surface.getContext("2d");
        ctx.drawImage(image, 0, 0, 64, 36);
        const pixels = ctx.getImageData(0, 0, 64, 36).data;
        const colors = new Set();
        for (let i = 0; i < pixels.length; i += 4)
          colors.add(
            `${pixels[i] >> 4},${pixels[i + 1] >> 4},${pixels[i + 2] >> 4}`,
          );
        return colors.size;
      } finally {
        image.close();
      }
    },
    [...bytes],
  );
  assert.ok(
    colors >= minColors,
    `Canvas appears blank (${colors} coarse colors)`,
  );
  return { colors, width: box.width, height: box.height };
}
