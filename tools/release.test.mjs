import { before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, readFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  finalizeRelease,
  packageRelease,
  readBundle,
  uploadRelease,
  validateManifest,
} from "./release.mjs";
import { fileURLToPath } from "node:url";
const revision = "a".repeat(40);
const releaseId = `${revision}-123-1`;
const game = {
  schemaVersion: 1,
  id: "2048",
  outputDir: "dist",
  entrypoint: "index.html",
  saveSchemaVersion: 1,
};
const repository = "michael-nguyen79/2048";

for (const [id, sourceRepository, asset, contentType] of [
  ["rota", "ROTA", "index.pck", "application/octet-stream"],
  [
    "supertux-classic",
    "SuperTux-Classic",
    "index.pck",
    "application/octet-stream",
  ],
  ["tiny-crate", "tiny_crate", "index.pck", "application/octet-stream"],
  ["openhole", "openhole", "index.pck", "application/octet-stream"],
  [
    "stitchfall",
    "stitchfall",
    "index.wasm.gz.part0",
    "application/octet-stream",
  ],
  ["mah", "mah", "browserconfig.xml", "application/xml"],
  [
    "babylonjs-boomer-shooter",
    "babylonjs-boomer-shooter",
    "kit.bin",
    "application/octet-stream",
  ],
  ["drive-mad", "drive-mad", "game.data", "application/octet-stream"],
  ["junction", "junction", "game.js", "application/javascript"],
  ["rookie", "rookie", "game.js", "application/javascript"],
  ["spppd", "spppd", "game.data", "application/octet-stream"],
  ["shifting-sands", "shifting-sands", "ship.glb", "model/gltf-binary"],
  ["shifting-sands", "shifting-sands", "piano.sf3", "application/octet-stream"],
  ["shifting-sands", "shifting-sands", "music.mid", "audio/midi"],
  ["shifting-sands", "shifting-sands", "music.m4a", "audio/mp4"],
  ["vue-tetris", "vue-tetris", "game.js", "application/javascript"],
  ["noob-parkour", "NoobParkour", "game.js", "application/javascript"],
  ["noob-parkour", "NoobParkour", "font.fnt", "application/xml"],
  ["noob-parkour", "NoobParkour", "shader.frag", "text/plain; charset=utf-8"],
  [
    "terminal-tanks",
    "TerminalTanks",
    "game.py",
    "text/x-python; charset=utf-8",
  ],
  ["terminal-tanks", "TerminalTanks", "python.zip", "application/zip"],
  [
    "terminal-tanks",
    "TerminalTanks",
    "spectrum.bin",
    "application/octet-stream",
  ],
  [
    "dungeon-scoundrel",
    "DungeonScoundrel",
    "game.js",
    "application/javascript",
  ],
]) {
  test(`packages ${id} with its trusted repository and public binary/data MIME`, async () => {
    const f = await fixture();
    await writeFile(path.join(f.sourceDir, asset), Buffer.from([0, 1, 2, 255]));
    const manifest = await packageRelease({
      ...f,
      game: { ...game, id },
      releaseId,
      sourceRevision: revision,
    });
    assert.equal(manifest.repository, `michael-nguyen79/${sourceRepository}`);
    assert.equal(manifest.bucket, `fg-game-${id}-prod`);
    assert.equal(
      manifest.files.find((file) => file.path === asset).contentType,
      contentType,
    );
    assert.equal(
      manifest.files.find((file) => file.path === asset).cacheControl,
      "public, max-age=31536000, immutable",
    );
    assert.deepEqual((await readBundle(f.outputDir)).manifest, manifest);
  });
}

test("allows only the declared Stitchfall raw chunk filename patterns", async () => {
  const f = await fixture();
  for (const name of [
    "index.wasm.part0",
    "index.pck.part12",
    "index.wasm.gz.part2",
  ]) {
    await writeFile(path.join(f.sourceDir, name), "chunk");
  }
  const manifest = await packageRelease({
    ...f,
    game: { ...game, id: "stitchfall" },
    releaseId,
    sourceRevision: revision,
  });
  assert.equal(
    manifest.files.filter(
      (file) => file.contentType === "application/octet-stream",
    ).length,
    3,
  );
  assert.ok(
    manifest.files.every((file) => !Object.hasOwn(file, "contentEncoding")),
  );
});

for (const [id, name] of [
  ["2048", "index.wasm.part0"],
  ["2048", "backup.pck"],
  ["2048", "private.bin"],
  ["2048", "game.data"],
  ["stitchfall", "private.pck.part0"],
  ["stitchfall", "index.pck.part-1"],
  ["stitchfall", "index.wasm.gz"],
  ["2048", "ship.glb"],
  ["2048", "piano.sf3"],
  ["2048", "music.mid"],
  ["2048", "music.m4a"],
  ["2048", "game.py"],
  ["2048", "python.zip"],
  ["2048", "font.fnt"],
  ["2048", "shader.frag"],
]) {
  test(`rejects unsupported binary path ${name} for ${id}`, async () => {
    const f = await fixture();
    await writeFile(path.join(f.sourceDir, name), "unexpected binary");
    await assert.rejects(
      packageRelease({
        ...f,
        game: { ...game, id },
        releaseId,
        sourceRevision: revision,
      }),
      /unsupported public asset/i,
    );
  });
}

const releaseScript = fileURLToPath(new URL("./release.mjs", import.meta.url));
const actionEnv = {
  GITHUB_ACTIONS: "true",
  GITHUB_REPOSITORY: repository,
  GITHUB_SHA: revision,
  GITHUB_RUN_ID: "123",
  GITHUB_RUN_ATTEMPT: "1",
};
before(() => {
  for (const name of [
    ...Object.keys(actionEnv),
    "GAME_EXPECTED_ID",
    "GAME_EXPECTED_REVISION",
    "GAME_EXPECTED_REPOSITORY",
    "GAME_EXPECTED_RELEASE_ID",
  ])
    delete process.env[name];
});
function useEnv(t, values) {
  const previous = Object.fromEntries(
    Object.keys(values).map((name) => [name, process.env[name]]),
  );
  Object.assign(process.env, values);
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "fg-release-"));
  const sourceDir = path.join(root, "dist"),
    outputDir = path.join(root, "bundle");
  await mkdir(path.join(sourceDir, "js"), { recursive: true });
  await writeFile(
    path.join(sourceDir, "index.html"),
    '<script src="js/game.js"></script>',
  );
  await writeFile(path.join(sourceDir, "js/game.js"), "window.started=true;");
  return { root, sourceDir, outputDir };
}
test("packages complete static build with hashes and fixed game destination", async () => {
  const f = await fixture();
  const manifest = await packageRelease({
    ...f,
    game,
    releaseId,
    sourceRevision: revision,
  });
  assert.equal(manifest.bucket, "fg-game-2048-prod");
  assert.equal(
    manifest.entrypoint,
    `https://2048.funnygames.dpdns.org/releases/${releaseId}/index.html`,
  );
  assert.equal(manifest.files.length, 2);
  assert.equal(
    manifest.files.find((f) => f.path === "js/game.js").contentType,
    "application/javascript",
  );
  assert.match(manifest.artifactSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual((await readBundle(f.outputDir)).manifest, manifest);
});
test("records the trusted repository and originating build identity in CI", async (t) => {
  useEnv(t, actionEnv);
  const f = await fixture();
  const manifest = await packageRelease({
    ...f,
    game,
    releaseId,
    sourceRevision: revision,
  });
  assert.equal(manifest.repository, repository);
  assert.deepEqual(manifest.provenance, {
    kind: "github-actions",
    runId: "123",
    buildAttempt: "1",
  });
});
async function packageFromCli(github) {
  const f = await fixture();
  const config = path.join(f.root, ".funnygames", "game.json");
  await mkdir(path.dirname(config));
  await writeFile(config, JSON.stringify(game));
  return spawnSync(
    process.execPath,
    [releaseScript, "package", config, f.outputDir],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        ...github,
        GAME_RELEASE_ID: releaseId,
        GAME_SOURCE_REVISION: revision,
      },
    },
  );
}
test("the CLI rejects packaging under a different repository even on the same revision", async () => {
  const result = await packageFromCli({
    ...actionEnv,
    GITHUB_REPOSITORY: "someone-else/2048",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /repository/i);
});
test("the CLI rejects a package that claims a different CI build attempt", async () => {
  const result = await packageFromCli({
    ...actionEnv,
    GITHUB_RUN_ATTEMPT: "2",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /build attempt/i);
});
test("retains validation of the legacy bootstrap receipt format", async () => {
  const f = await fixture();
  const {
    repository: _,
    provenance,
    ...legacy
  } = await packageRelease({
    ...f,
    game,
    releaseId,
    sourceRevision: revision,
  });
  assert.deepEqual(provenance, {
    kind: "bootstrap",
    runId: "123",
    buildAttempt: "1",
  });
  const ready = {
    ...legacy,
    status: "ready",
    verifiedAt: "2026-11-30T00:00:00.000Z",
  };
  assert.equal(validateManifest(ready), ready);
});
test("rejects a symlinked source directory before packaging", async () => {
  const f = await fixture();
  const sourceDir = path.join(f.root, "linked-source");
  await symlink(f.sourceDir, sourceDir);
  await assert.rejects(
    packageRelease({
      ...f,
      sourceDir,
      game,
      releaseId,
      sourceRevision: revision,
    }),
    /symlink/i,
  );
});
test("rejects output directory overrides and uses the Expo export directory", async () => {
  const f = await fixture();
  const expo = { ...game, id: "ordinary-puzzles", outputDir: "dist-web" };
  for (const options of [
    { ...game, outputDir: "../private/dist" },
    { ...expo, outputDir: "dist" },
  ]) {
    await assert.rejects(
      packageRelease({
        ...f,
        game: options,
        releaseId,
        sourceRevision: revision,
      }),
      /output directory/i,
    );
  }
  await packageRelease({
    ...f,
    game: expo,
    releaseId,
    sourceRevision: revision,
  });
});
for (const { id, file, contentType } of [
  {
    id: "pocket-aces",
    file: "packs/private.json",
    contentType: "application/json",
  },
  {
    id: "rush",
    file: "backup.sqlite3",
    contentType: "application/octet-stream",
  },
  {
    id: "2048",
    file: "playwright-report/index.html",
    contentType: "text/html; charset=utf-8",
  },
  {
    id: "2048",
    file: "test-results/output.txt",
    contentType: "text/plain; charset=utf-8",
  },
  {
    id: "2048",
    file: "coverage/index.html",
    contentType: "text/html; charset=utf-8",
  },
  {
    id: "2048",
    file: "assets/package-lock.json",
    contentType: "application/json",
  },
  { id: "2048", file: "electron.js", contentType: "application/javascript" },
  {
    id: "2048",
    file: "assets/notes.unknown",
    contentType: "application/octet-stream",
  },
]) {
  test(`rejects ${file} from ${id} source and received bundles`, async () => {
    const f = await fixture();
    const options = {
      ...f,
      game: { ...game, id },
      releaseId,
      sourceRevision: revision,
    };
    const manifest = await packageRelease(options);
    const bytes = "private contents";
    const sha256 = (data) => createHash("sha256").update(data).digest("hex");
    manifest.files.push({
      path: file,
      size: bytes.length,
      sha256: sha256(bytes),
      contentType,
      cacheControl: "public, max-age=31536000, immutable",
    });
    manifest.artifactSha256 = sha256(JSON.stringify(manifest.files));
    const bundleFile = path.join(f.outputDir, "files", file);
    await mkdir(path.dirname(bundleFile), { recursive: true });
    await writeFile(bundleFile, bytes);
    await writeFile(
      path.join(f.outputDir, "manifest.json"),
      JSON.stringify(manifest),
    );
    const sourceFile = path.join(f.sourceDir, file);
    await mkdir(path.dirname(sourceFile), { recursive: true });
    await writeFile(sourceFile, bytes);
    const errors = await Promise.allSettled([
      readBundle(f.outputDir),
      packageRelease({
        ...options,
        outputDir: path.join(f.root, "second-bundle"),
      }),
    ]);
    for (const result of errors) {
      assert.equal(result.status, "rejected");
      assert.match(result.reason.message, /forbidden|unsupported/i);
    }
  });
}
test("rejects symlink assets and accidental private source before packaging", async () => {
  const f = await fixture();
  await symlink("/etc/hosts", path.join(f.sourceDir, "secret"));
  await assert.rejects(
    packageRelease({ ...f, game, releaseId, sourceRevision: revision }),
    /symlink/i,
  );
  const g = await fixture();
  await writeFile(path.join(g.sourceDir, ".env"), "private");
  await assert.rejects(
    packageRelease({ ...g, game, releaseId, sourceRevision: revision }),
    /forbidden/i,
  );
});
test("detects artifact mutation and traversal in received manifest", async () => {
  const f = await fixture();
  await packageRelease({ ...f, game, releaseId, sourceRevision: revision });
  await writeFile(path.join(f.outputDir, "files/js/game.js"), "mutated");
  await assert.rejects(readBundle(f.outputDir), /hash|integrity/i);
  const g = await fixture();
  await packageRelease({ ...g, game, releaseId, sourceRevision: revision });
  const m = JSON.parse(await readFile(path.join(g.outputDir, "manifest.json")));
  m.files[0].path = "../outside";
  await writeFile(path.join(g.outputDir, "manifest.json"), JSON.stringify(m));
  await assert.rejects(readBundle(g.outputDir), /path/i);
});
test("failed public verification never writes ready receipt", async () => {
  const f = await fixture();
  await packageRelease({ ...f, game, releaseId, sourceRevision: revision });
  const writes = [];
  await assert.rejects(
    uploadRelease({
      bundleDir: f.outputDir,
      client: {
        list: async () => [],
        put: async (o) => writes.push(o.key),
      },
      fetchImpl: async () =>
        new Response("wrong", { headers: { "content-type": "text/html" } }),
    }),
    /integrity|cache|MIME/i,
  );
  assert.equal(
    writes.some((k) => k.endsWith("/release.json")),
    false,
  );
});
test("allows Expo generated assets/src paths while rejecting root source directories", async () => {
  const f = await fixture();
  await mkdir(path.join(f.sourceDir, "assets/src/op-home"), {
    recursive: true,
  });
  await writeFile(
    path.join(f.sourceDir, "assets/src/op-home/logo.png"),
    "image",
  );
  const m = await packageRelease({
    ...f,
    game,
    releaseId,
    sourceRevision: revision,
  });
  assert.ok(m.files.some((f) => f.path === "assets/src/op-home/logo.png"));
});
test("abandoned disjoint objects make the whole release prefix unavailable", async () => {
  const f = await fixture();
  await packageRelease({ ...f, game, releaseId, sourceRevision: revision });
  let writes = 0;
  await assert.rejects(
    uploadRelease({
      bundleDir: f.outputDir,
      client: {
        list: async () => [{ key: `releases/${releaseId}/orphan.txt` }],
        put: async () => writes++,
      },
      fetchImpl: async () => new Response("no"),
    }),
    /exists/i,
  );
  assert.equal(writes, 0);
});
test("rejects a symlinked bundle files directory", async () => {
  const f = await fixture();
  await packageRelease({ ...f, game, releaseId, sourceRevision: revision });
  const { rename } = await import("node:fs/promises");
  await rename(
    path.join(f.outputDir, "files"),
    path.join(f.outputDir, "real-files"),
  );
  await symlink(
    path.join(f.outputDir, "real-files"),
    path.join(f.outputDir, "files"),
  );
  await assert.rejects(readBundle(f.outputDir), /symlink/i);
});
test("rejects a symlinked bundle root", async () => {
  const f = await fixture();
  await packageRelease({ ...f, game, releaseId, sourceRevision: revision });
  const symlinkedBundle = path.join(f.root, "linked-bundle");
  await symlink(f.outputDir, symlinkedBundle);
  await assert.rejects(readBundle(`${symlinkedBundle}/`), /symlink/i);
});

function publicStore() {
  const objects = new Map();
  const writes = [];
  const reads = [];
  return {
    objects,
    writes,
    reads,
    client: {
      list: async ({ prefix }) =>
        [...objects.keys()].filter((key) => key.startsWith(prefix)),
      put: async (object) => {
        assert.equal(object.ifNoneMatch, "*");
        if (objects.has(object.key)) throw new Error("Object already exists");
        objects.set(object.key, object);
        writes.push(object.key);
      },
    },
    fetchImpl: async (url, { redirect, signal }) => {
      assert.equal(redirect, "error");
      assert.ok(signal instanceof AbortSignal);
      const key = decodeURIComponent(new URL(url).pathname.slice(1));
      reads.push(key);
      const object = objects.get(key);
      return new Response(object?.body, {
        status: object ? 200 : 404,
        headers: {
          "content-type": object?.contentType ?? "text/plain",
          "cache-control": object?.cacheControl ?? "no-store",
        },
      });
    },
  };
}
function passingBrowserReport({
  id,
  releaseId,
  sourceRevision,
  artifactSha256,
  entrypoint,
}) {
  return {
    status: "passed",
    id,
    releaseId,
    sourceRevision,
    artifactSha256,
    entrypoint,
    kind: "public-browser",
  };
}
test("upload verifies the public files without writing a ready receipt", async () => {
  const f = await fixture();
  const manifest = await packageRelease({
    ...f,
    game,
    releaseId,
    sourceRevision: revision,
  });
  const store = publicStore();
  const uploaded = await uploadRelease({ bundleDir: f.outputDir, ...store });
  assert.deepEqual(uploaded, manifest);
  assert.deepEqual(store.writes, [
    `releases/${releaseId}/js/game.js`,
    `releases/${releaseId}/index.html`,
  ]);
  assert.deepEqual([...store.reads].sort(), [...store.writes].sort());
});
test("finalization rejects a missing, mismatched or altered browser report", async () => {
  const f = await fixture();
  const manifest = await packageRelease({
    ...f,
    game,
    releaseId,
    sourceRevision: revision,
  });
  const store = publicStore();
  const args = { bundleDir: f.outputDir, ...store };
  await uploadRelease(args);
  const passing = passingBrowserReport(manifest);
  for (const verification of [
    undefined,
    Object.assign([], passing),
    { ...passing, status: "skipped" },
    { ...passing, releaseId: `${revision}-123-2` },
    { ...passing, artifactSha256: "b".repeat(64) },
    { ...passing, entrypoint: `${passing.entrypoint}?not-verified` },
    { ...passing, kind: "local-browser" },
    { ...passing, extra: "unexpected" },
  ]) {
    await assert.rejects(
      finalizeRelease({ ...args, verification }),
      /verification/i,
    );
  }
  assert.equal(store.objects.has(`releases/${releaseId}/release.json`), false);
});
test("finalization verifies public bytes again before conditionally writing the receipt", async () => {
  const f = await fixture();
  const manifest = await packageRelease({
    ...f,
    game,
    releaseId,
    sourceRevision: revision,
  });
  const store = publicStore();
  const args = { bundleDir: f.outputDir, ...store };
  await uploadRelease(args);
  const verification = passingBrowserReport(manifest);
  const asset = store.objects.get(`releases/${releaseId}/js/game.js`);
  const source = asset.body;
  asset.body = "changed after upload";
  await assert.rejects(
    finalizeRelease({ ...args, verification }),
    /integrity/i,
  );
  assert.equal(store.objects.has(`releases/${releaseId}/release.json`), false);
  asset.body = source;
  store.reads.length = 0;

  const receipt = await finalizeRelease({ ...args, verification });
  assert.equal(receipt.status, "ready");
  assert.deepEqual(receipt.runtimeVerification, verification);
  assert.deepEqual(receipt.provenance, manifest.provenance);
  assert.equal(store.writes.at(-1), `releases/${releaseId}/release.json`);
  assert.deepEqual(
    JSON.parse(store.objects.get(store.writes.at(-1)).body),
    receipt,
  );
  assert.deepEqual([...store.reads].sort(), store.writes.slice(0, -1).sort());
  await assert.rejects(finalizeRelease({ ...args, verification }), /exists/i);
});
test("upload rejects public cache drift even when the immutable directive is present", async () => {
  const f = await fixture();
  await packageRelease({ ...f, game, releaseId, sourceRevision: revision });
  const store = publicStore();
  await assert.rejects(
    uploadRelease({
      bundleDir: f.outputDir,
      ...store,
      fetchImpl: async (...args) => {
        const response = await store.fetchImpl(...args);
        response.headers.set("cache-control", "public, max-age=60, immutable");
        return response;
      },
    }),
    /cache/i,
  );
});
test("binds upload and finalization to the expected caller before object-store access", async (t) => {
  useEnv(t, actionEnv);
  const f = await fixture();
  const manifest = await packageRelease({
    ...f,
    game,
    releaseId,
    sourceRevision: revision,
  });
  const verification = passingBrowserReport(manifest);
  let externalCalls = 0;
  const args = {
    bundleDir: f.outputDir,
    client: {
      list: async () => externalCalls++,
      put: async () => externalCalls++,
    },
    fetchImpl: async () => externalCalls++,
    verification,
  };
  process.env.GAME_EXPECTED_REPOSITORY = "someone-else/2048";
  for (const stage of [uploadRelease, finalizeRelease])
    await assert.rejects(stage(args), /repository/i);
  process.env.GAME_EXPECTED_REPOSITORY = repository;
  process.env.GAME_EXPECTED_RELEASE_ID = `${revision}-123-2`;
  for (const stage of [uploadRelease, finalizeRelease])
    await assert.rejects(stage(args), /release/i);
  assert.equal(externalCalls, 0);
  delete process.env.GAME_EXPECTED_REPOSITORY;
  delete process.env.GAME_EXPECTED_RELEASE_ID;
});
test("publishes an earlier build attempt only when it belongs to the current CI run", async (t) => {
  useEnv(t, {
    ...actionEnv,
    GAME_EXPECTED_ID: game.id,
    GAME_EXPECTED_REVISION: revision,
    GAME_EXPECTED_REPOSITORY: repository,
    GAME_EXPECTED_RELEASE_ID: releaseId,
  });
  const f = await fixture();
  const manifest = await packageRelease({
    ...f,
    game,
    releaseId,
    sourceRevision: revision,
  });
  process.env.GITHUB_RUN_ID = "124";
  const store = publicStore();
  const args = { bundleDir: f.outputDir, ...store };
  await assert.rejects(uploadRelease(args), /run/i);
  assert.equal(store.writes.length, 0);
  process.env.GITHUB_RUN_ID = "123";
  process.env.GITHUB_RUN_ATTEMPT = "2";
  await uploadRelease(args);
  const receipt = await finalizeRelease({
    ...args,
    verification: passingBrowserReport(manifest),
  });
  assert.equal(receipt.provenance.buildAttempt, "1");
});
test("upload retries transient HTTP 500 during public integrity verification", async () => {
  const f = await fixture();
  const manifest = await packageRelease({
    ...f,
    game,
    releaseId,
    sourceRevision: revision,
  });
  const store = publicStore();
  let failedOnce = false;
  const uploaded = await uploadRelease({
    bundleDir: f.outputDir,
    client: store.client,
    retryDelayMs: 1,
    fetchImpl: async (url, init) => {
      if (!failedOnce && url.endsWith("/js/game.js")) {
        failedOnce = true;
        return new Response("temporary error", { status: 500 });
      }
      return store.fetchImpl(url, init);
    },
  });
  assert.equal(failedOnce, true);
  assert.deepEqual(uploaded, manifest);
});
test("upload fails closed when HTTP 500 persists during public integrity verification", async () => {
  const f = await fixture();
  await packageRelease({
    ...f,
    game,
    releaseId,
    sourceRevision: revision,
  });
  const store = publicStore();
  let gameJsAttempts = 0;
  await assert.rejects(
    uploadRelease({
      bundleDir: f.outputDir,
      client: store.client,
      retryDelayMs: 1,
      fetchImpl: async (url, init) => {
        if (url.endsWith("/js/game.js")) {
          gameJsAttempts++;
          return new Response("persistent error", { status: 500 });
        }
        return store.fetchImpl(url, init);
      },
    }),
    /Public integrity HTTP 500: js\/game\.js/,
  );
  assert.equal(gameJsAttempts, 5);
});
test("upload retries transient body timeout during public integrity verification", async () => {
  const f = await fixture();
  const manifest = await packageRelease({
    ...f,
    game,
    releaseId,
    sourceRevision: revision,
  });
  const store = publicStore();
  let gameJsAttempts = 0;
  const uploaded = await uploadRelease({
    bundleDir: f.outputDir,
    client: store.client,
    retryDelayMs: 1,
    fetchImpl: async (url, init) => {
      if (url.endsWith("/js/game.js") && gameJsAttempts++ === 0) {
        return {
          status: 200,
          headers: new Headers({
            "content-type": "application/javascript",
            "cache-control": "public, max-age=31536000, immutable",
          }),
          arrayBuffer: async () => {
            throw new DOMException(
              "The operation was aborted due to timeout",
              "TimeoutError",
            );
          },
        };
      }
      return store.fetchImpl(url, init);
    },
  });
  assert.equal(gameJsAttempts, 2);
  assert.deepEqual(uploaded, manifest);
});
test("upload reports file path when fetch timeout persists during public integrity verification", async () => {
  const f = await fixture();
  await packageRelease({
    ...f,
    game,
    releaseId,
    sourceRevision: revision,
  });
  const store = publicStore();
  let gameJsAttempts = 0;
  await assert.rejects(
    uploadRelease({
      bundleDir: f.outputDir,
      client: store.client,
      retryDelayMs: 1,
      fetchImpl: async (url, init) => {
        if (url.endsWith("/js/game.js")) {
          gameJsAttempts++;
          throw new DOMException(
            "The operation was aborted due to timeout",
            "TimeoutError",
          );
        }
        return store.fetchImpl(url, init);
      },
    }),
    /Public integrity fetch failed \(.*timeout.*\): js\/game\.js/i,
  );
  assert.equal(gameJsAttempts, 5);
});
test("the CLI rejects the former single-step publish command", () => {
  const { status, stderr } = spawnSync(
    process.execPath,
    [releaseScript, "publish", "unused-bundle"],
    { encoding: "utf8" },
  );
  assert.equal(status, 1);
  assert.match(stderr, /upload.*live.*verification.*finalize/i);
});
