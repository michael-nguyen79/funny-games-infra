import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import {
  GAME_IDS,
  chromiumLaunchOptions,
  gameViewport,
  portalDocument,
  verifyGameInPortal,
} from "./game-checks.mjs";

let browser, server, origin;
before(async () => {
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    if (req.url === "/release/escape/index.html") {
      res.end('<script src="/outside-release.js"></script>');
    } else if (req.url === "/portal-escape") {
      res.end(
        '<script src="https://funnygames.dpdns.org/unexpected-runtime.js"></script>',
      );
    } else if (req.url === "/animated-canvas") {
      res.end(`<!doctype html><style>body{margin:0}</style><canvas id="canvas" width="1280" height="720" tabindex="0"></canvas><script>
        console.log('Godot Engine v3.6.2.stable.official');console.log('OpenGL ES 3.0 Renderer: Test');
        let n=0;const ctx=document.querySelector('canvas').getContext('2d');function draw(){n++;for(let y=0;y<6;y++)for(let x=0;x<12;x++){ctx.fillStyle='hsl('+((n+x*25+y*12)%360)+',80%,55%)';ctx.fillRect(x*110,y*120,110,120)}requestAnimationFrame(draw)}draw();
      </script>`);
    } else if (req.url === "/tiles") {
      res.end(`<!doctype html><div class="tile">2</div><div class="tile">2</div><button class="restart-button">New Game</button><script>
        addEventListener('keydown', e => { if (e.key.startsWith('Arrow')) { const t=document.createElement('div');t.className='tile';t.textContent='4';document.body.appendChild(t); }});
        document.querySelector('button').onclick=()=>{document.querySelectorAll('.tile').forEach((t,i)=>{if(i>1)t.remove()})};
      </script>`);
    } else if (req.url === "/static-canvas") {
      res.end(`<!doctype html><canvas id="canvas" width="1280" height="720" tabindex="0"></canvas><script>
        const c=document.querySelector('canvas').getContext('2d');c.fillStyle='black';c.fillRect(0,0,1280,720);
        console.log('Godot Engine v4.7.2.stable.official');console.log('OpenGL ES 3.0 Renderer: Test');
        console.log('Build configuration: Emscripten, single-threaded, no GDExtension support.');
      </script>`);
    } else if (req.url === "/error") {
      res.end(`<script>console.error('SCRIPT ERROR: failed startup')</script>`);
    } else if (req.url === "/external") {
      res.end(`<script src="https://outside.example/runtime.js"></script>`);
    } else res.end("<!doctype html><title>Empty export</title>");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(chromiumLaunchOptions());
});
after(async () => {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test("every registered game has an explicit browser profile", async () => {
  const registry = JSON.parse(
    await readFile(new URL("../games/registry.json", import.meta.url), "utf8"),
  );
  assert.deepEqual(
    [...GAME_IDS].sort(),
    registry.games.map((game) => game.id).sort(),
  );
  assert.deepEqual(gameViewport("openhole"), { width: 720, height: 1280 });
  assert.deepEqual(gameViewport("stitchfall"), { width: 1280, height: 720 });
});

test("unknown IDs fail closed before creating a browser context", async () => {
  for (const id of ["unknown", "__proto__", "constructor", ""]) {
    assert.throws(() => gameViewport(id), /Unhandled game/);
    await assert.rejects(
      verifyGameInPortal(null, { id, entrypoint: origin }),
      /Unhandled game/,
    );
  }
});

test("portal sandbox matches the real portal and fills its viewport", () => {
  assert.match(
    portalDocument("10block", `${origin}/tiles`),
    /sandbox="allow-scripts allow-same-origin allow-popups"/,
  );
  const normal = portalDocument("openhole", `${origin}/static-canvas`);
  assert.match(normal, /sandbox="allow-scripts allow-same-origin"/);
  assert.doesNotMatch(
    normal,
    /allow-popups|Cross-Origin-Embedder-Policy|Cross-Origin-Opener-Policy/,
  );
  assert.match(normal, /height:100%/);
  const sands = portalDocument("shifting-sands", `${origin}/game/index.html`);
  assert.match(sands, /index\.html\?title=&amp;quality=low/);
  assert.doesNotMatch(sands, /nointro|auto=/);
  assert.match(
    portalDocument("babylonjs-boomer-shooter", `${origin}/blank`),
    /sandbox="allow-scripts allow-same-origin allow-pointer-lock"/,
  );
});

test("a real iframe receives input and restarts the 2048 fixture", async () => {
  await verifyGameInPortal(browser, {
    id: "2048",
    entrypoint: `${origin}/tiles`,
    timeoutMs: 2000,
  });
});

test("blank HTML cannot pass any registered game profile", async (t) => {
  for (const id of GAME_IDS)
    await t.test(id, async () => {
      await assert.rejects(
        verifyGameInPortal(browser, {
          id,
          entrypoint: `${origin}/blank`,
          timeoutMs: 250,
        }),
      );
    });
});

test("an engine banner and a blank canvas do not prove a game started", async (t) => {
  for (const id of [
    "rota",
    "supertux-classic",
    "tiny-crate",
    "openhole",
    "stitchfall",
  ])
    await t.test(id, async () => {
      await assert.rejects(
        verifyGameInPortal(browser, {
          id,
          entrypoint: `${origin}/static-canvas`,
          timeoutMs: 400,
        }),
      );
    });
});

test("runtime errors and external script requests fail verification", async () => {
  for (const route of ["error", "external"])
    await assert.rejects(
      verifyGameInPortal(browser, {
        id: "2048",
        entrypoint: `${origin}/${route}`,
        timeoutMs: 300,
      }),
      /SCRIPT ERROR|External runtime request/,
    );
});

// These paths return HTTP 200 if requested; a successful response from an
// unversioned file or the portal must still never satisfy an immutable release.
test("same-origin paths outside the release and extra parent paths are blocked", async () => {
  await assert.rejects(
    verifyGameInPortal(browser, {
      id: "2048",
      entrypoint: `${origin}/release/escape/index.html`,
      timeoutMs: 300,
    }),
    /outside release base/,
  );
  await assert.rejects(
    verifyGameInPortal(browser, {
      id: "2048",
      entrypoint: `${origin}/portal-escape`,
      timeoutMs: 300,
    }),
    /External runtime request/,
  );
});

test("animated engine-like canvas which ignores input cannot pass SuperTux", async () => {
  await assert.rejects(
    verifyGameInPortal(browser, {
      id: "supertux-classic",
      entrypoint: `${origin}/animated-canvas`,
      timeoutMs: 15000,
    }),
    /SuperTux.*(?:spawn|movement|pause)/,
  );
});
