import { writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import { readBundle } from "./release.mjs";
import {
  chromiumLaunchOptions,
  gameViewport,
  verifyGameInPortal,
} from "./game-checks.mjs";

if (process.env.AWS_SECRET_ACCESS_KEY || process.env.CLOUDFLARE_API_TOKEN)
  throw new Error(
    "Public browser verification must run without production credentials",
  );
const { manifest: m } = await readBundle(process.argv[2]);
const out = process.argv[3];
if (!out) throw new Error("Verification output path required");
gameViewport(m.id);
const browser = await chromium.launch(chromiumLaunchOptions());
try {
  await verifyGameInPortal(browser, {
    id: m.id,
    entrypoint: m.entrypoint,
    failureScreenshot: path.resolve(
      process.env.GAME_BROWSER_FAILURE_DIR || "test-results",
      `${m.id}-public.png`,
    ),
  });
  const report = {
    status: "passed",
    kind: "public-browser",
    id: m.id,
    releaseId: m.releaseId,
    sourceRevision: m.sourceRevision,
    artifactSha256: m.artifactSha256,
    entrypoint: m.entrypoint,
  };
  await writeFile(out, JSON.stringify(report, null, 2) + "\n");
  console.log(
    `PASS ${m.id}: public CDN startup/gameplay in canonical portal frame`,
  );
} finally {
  await browser.close();
}
