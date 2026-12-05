import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { readBundle } from "./release.mjs";
import { respondToObject } from "./object-response.mjs";
import {
  chromiumLaunchOptions,
  gameViewport,
  verifyGameInPortal,
} from "./game-checks.mjs";

const { manifest, root } = await readBundle(process.argv[2]);
gameViewport(manifest.id); // Reject a newly registered game until its gameplay check exists.
const map = new Map(
  manifest.files.map((file) => [
    manifest.basePath + file.path.split("/").map(encodeURIComponent).join("/"),
    file,
  ]),
);
const servingErrors = [];
const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = map.get(pathname);
    if (!file) {
      servingErrors.push(`404 ${pathname}`);
      respondToObject(req, res);
      return;
    }
    respondToObject(req, res, {
      bytes: await readFile(`${root}/files/${file.path}`),
      contentType: file.contentType,
      cacheControl: file.cacheControl,
    });
  } catch (error) {
    servingErrors.push(error.message);
    res.writeHead(500);
    res.end("Read failed");
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch(chromiumLaunchOptions());
  await verifyGameInPortal(browser, {
    id: manifest.id,
    entrypoint: origin + manifest.basePath + "index.html",
    failureScreenshot: path.resolve(
      process.env.GAME_BROWSER_FAILURE_DIR || "test-results",
      `${manifest.id}-local.png`,
    ),
  });
  assert.deepEqual(
    servingErrors,
    [],
    "Exact-object server received missing asset requests",
  );
  console.log(
    `PASS ${manifest.id}: exact-object nested startup/gameplay in portal frame, no failed assets or external requests`,
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
