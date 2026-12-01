import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { readBundle } from "./release.mjs";
const { manifest, root } = await readBundle(process.argv[2]);
const map = new Map(
  manifest.files.map((f) => [
    manifest.basePath + f.path.split("/").map(encodeURIComponent).join("/"),
    f,
  ]),
);
const server = createServer(async (req, res) => {
  const file = map.get(new URL(req.url, "http://localhost").pathname);
  if (!file) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  res.writeHead(200, {
    "content-type": file.contentType,
    "cache-control": file.cacheControl,
  });
  res.end(await readFile(`${root}/files/${file.path}`));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({
      viewport: { width: 1024, height: 768 },
    }),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400 && new URL(r.url()).pathname !== "/favicon.ico")
      errors.push(`${r.status()} ${r.url()}`);
  });
  await page.route("**/*", (route) => {
    if (new URL(route.request().url()).origin !== origin) {
      errors.push(`External request: ${route.request().url()}`);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(origin + manifest.basePath + "index.html");
  await page.waitForLoadState("networkidle");
  const gate = page.getByRole("button", { name: /tap to play/i });
  if (await gate.count()) await gate.click();
  await page.waitForLoadState("networkidle");
  if (manifest.id === "2048") {
    for (const key of ["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"])
      await page.keyboard.press(key);
    if ((await page.locator(".tile").count()) < 2)
      throw new Error("2048 did not start");
  }
  if (errors.length) throw new Error(errors.join("\n"));
  console.log(
    `PASS ${manifest.id}: exact-object nested build, no failed assets or external requests`,
  );
} finally {
  await browser?.close();
  server.close();
}
