import { createHash } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  writeFile,
  lstat,
  realpath,
} from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const registry = JSON.parse(
  await readFile(new URL("../games/registry.json", import.meta.url), "utf8"),
);
const games = new Map(
  registry.games.map((game) => [
    game.id,
    {
      ...game,
      outputDir: game.id === "ordinary-puzzles" ? "dist-web" : "dist",
    },
  ]),
);
export const IDS = [...games.keys()];
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const immutable = "public, max-age=31536000, immutable";
const revalidate = "no-cache, max-age=0, must-revalidate";
const transferConcurrency = 6;
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
  ".pck": "application/octet-stream",
  ".xml": "application/xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".otf": "font/otf",
  ".ttf": "font/ttf",
  ".eot": "application/vnd.ms-fontobject",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
};
const gameTypes = {
  "noob-parkour": {
    ".fnt": "application/xml",
    ".frag": "text/plain; charset=utf-8",
  },
  "shifting-sands": {
    ".glb": "model/gltf-binary",
    ".m4a": "audio/mp4",
    ".mid": "audio/midi",
    ".sf3": "application/octet-stream",
  },
  "terminal-tanks": {
    ".py": "text/x-python; charset=utf-8",
    ".zip": "application/zip",
    ".bin": "application/octet-stream",
  },
};
const privateRoots = new Set([
  "node_modules",
  "src",
  "tests",
  "playwright-report",
  "test-results",
  "coverage",
]);
const privateNames = new Set([
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "electron.js",
]);

function validateAssetPath(id, p) {
  if (
    typeof p !== "string" ||
    !p ||
    p.startsWith("/") ||
    p.includes("\\") ||
    p.split("/").some((x) => !x || x === "." || x === "..") ||
    /[\x00-\x1f]/.test(p)
  )
    throw new Error(`Invalid asset path: ${p}`);
  const normalized = p.toLowerCase();
  const parts = normalized.split("/");
  if (
    privateRoots.has(parts[0]) ||
    (id === "pocket-aces" && parts[0] === "packs") ||
    parts.some((part) => part.startsWith(".") || privateNames.has(part)) ||
    normalized === "release.json"
  ) {
    throw new Error(`Forbidden asset path: ${p}`);
  }
}
function fileMetadata(id, filename) {
  validateAssetPath(id, filename);
  const extension = path.extname(filename).toLowerCase();
  const contentType =
    gameTypes[id]?.[extension] ??
    ((id === "babylonjs-boomer-shooter" && extension === ".bin") ||
    (["spppd", "drive-mad"].includes(id) && extension === ".data")
      ? "application/octet-stream"
      : id === "stitchfall" &&
          /^index\.(?:wasm|pck)(?:\.gz)?\.part[0-9]+$/.test(filename)
        ? "application/octet-stream"
        : extension === ".pck" && !games.get(id)?.engine?.startsWith("godot")
          ? undefined
          : types[extension]);
  if (!contentType) throw new Error(`Unsupported public asset: ${filename}`);
  const cacheControl = /(^|\/)(sw|service-worker)\.js$/i.test(filename)
    ? revalidate
    : immutable;
  return { contentType, cacheControl };
}
function validateIdentity(m) {
  const game = games.get(m?.id);
  if (!game || m.schemaVersion !== 1 || m.saveSchemaVersion !== 1)
    throw new Error("Invalid game metadata");
  if (
    typeof m.releaseId !== "string" ||
    !/^[a-f0-9]{40}-[0-9]+-[1-9][0-9]*$/.test(m.releaseId) ||
    m.sourceRevision !== m.releaseId.slice(0, 40)
  )
    throw new Error("Invalid release identity");
  const bucket = `fg-game-${m.id}-prod`,
    basePath = `/releases/${m.releaseId}/`,
    host = `${m.id}.funnygames.dpdns.org`;
  if (
    m.bucket !== bucket ||
    m.basePath !== basePath ||
    m.entrypoint !== `https://${host}${basePath}index.html`
  )
    throw new Error("Invalid release destination");
  return game;
}
function validateProvenance(manifest, game) {
  const { provenance, repository } = manifest;
  if (provenance === undefined && repository === undefined) return;
  if (repository !== game.repository)
    throw new Error("Invalid source repository");
  const [, runId, buildAttempt] = manifest.releaseId.split("-");
  if (
    !["github-actions", "bootstrap"].includes(provenance?.kind) ||
    provenance.runId !== runId ||
    provenance.buildAttempt !== buildAttempt
  ) {
    throw new Error("Invalid build provenance");
  }
}
function validateGitHubBuild(manifest, packaging) {
  if (process.env.GITHUB_ACTIONS !== "true") return;
  const { GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT } =
    process.env;
  if (manifest.repository !== GITHUB_REPOSITORY)
    throw new Error("Unexpected GitHub source repository");
  if (manifest.sourceRevision !== GITHUB_SHA)
    throw new Error("Unexpected GitHub source revision");
  const { kind, runId, buildAttempt } = manifest.provenance;
  if (kind !== "github-actions" || runId !== GITHUB_RUN_ID)
    throw new Error("Unexpected GitHub build run");
  // A failed publish job may be rerun using the originating build attempt.
  if (
    !/^[1-9][0-9]*$/.test(GITHUB_RUN_ATTEMPT ?? "") ||
    (packaging
      ? buildAttempt !== GITHUB_RUN_ATTEMPT
      : BigInt(buildAttempt) > BigInt(GITHUB_RUN_ATTEMPT))
  ) {
    throw new Error("Unexpected GitHub build attempt");
  }
}
async function realDirectory(directory, label) {
  const absolute = path.resolve(directory);
  const info = await lstat(absolute);
  if (info.isSymbolicLink()) throw new Error(`Symlink ${label}`);
  if (!info.isDirectory()) throw new Error(`Invalid ${label}`);
  return realpath(absolute);
}
async function listFiles(id, root, relative = "") {
  const files = [];
  for (const entry of await readdir(path.join(root, relative), {
    withFileTypes: true,
  })) {
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`Symlink asset: ${name}`);
    if (entry.isDirectory()) {
      validateAssetPath(id, name);
      files.push(...(await listFiles(id, root, name)));
    } else if (entry.isFile()) {
      fileMetadata(id, name);
      files.push(name);
    } else throw new Error(`Unsupported asset: ${name}`);
  }
  return files.sort();
}
function digestFiles(files) {
  return sha256(JSON.stringify(files));
}
function createManifest({ game, releaseId, sourceRevision }) {
  if (game.entrypoint !== "index.html")
    throw new Error("Entrypoint must be index.html");
  const manifest = {
    schemaVersion: 1,
    id: game.id,
    saveSchemaVersion: game.saveSchemaVersion,
    releaseId,
    sourceRevision,
    bucket: `fg-game-${game.id}-prod`,
    basePath: `/releases/${releaseId}/`,
    entrypoint: `https://${game.id}.funnygames.dpdns.org/releases/${releaseId}/index.html`,
    files: [],
  };
  const trustedGame = validateIdentity(manifest);
  if (game.outputDir !== trustedGame.outputDir) {
    throw new Error(
      `Unexpected output directory for ${game.id}: expected ${trustedGame.outputDir}`,
    );
  }
  const [, runId, buildAttempt] = releaseId.split("-");
  manifest.repository = trustedGame.repository;
  manifest.provenance = {
    kind:
      process.env.GITHUB_ACTIONS === "true" ? "github-actions" : "bootstrap",
    runId,
    buildAttempt,
  };
  return manifest;
}
export async function packageRelease(options) {
  return packageBundle(options, createManifest(options));
}
async function packageBundle({ sourceDir, outputDir }, manifest) {
  const source = await realDirectory(sourceDir, "source directory");
  const target = path.resolve(outputDir);
  const out = path.join(
    await realpath(path.dirname(target)),
    path.basename(target),
  );
  if (out === source || out.startsWith(`${source}${path.sep}`))
    throw new Error("Bundle output must be outside source");
  const names = await listFiles(manifest.id, source);
  if (!names.includes("index.html")) throw new Error("Missing index.html");
  await mkdir(out, { recursive: false });
  await mkdir(path.join(out, "files"));
  for (const name of names) {
    const bytes = await readFile(path.join(source, name));
    const item = {
      path: name,
      size: bytes.length,
      sha256: sha256(bytes),
      ...fileMetadata(manifest.id, name),
    };
    manifest.files.push(item);
    await mkdir(path.dirname(path.join(out, "files", name)), {
      recursive: true,
    });
    await writeFile(path.join(out, "files", name), bytes);
  }
  manifest.artifactSha256 = digestFiles(manifest.files);
  await writeFile(
    path.join(out, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  return manifest;
}
export function validateManifest(manifest) {
  const game = validateIdentity(manifest);
  validateProvenance(manifest, game);
  if (!Array.isArray(manifest.files) || !manifest.files.length)
    throw new Error("Missing release files manifest");
  const seen = new Set();
  for (const f of manifest.files) {
    const expected = fileMetadata(manifest.id, f.path);
    if (seen.has(f.path)) throw new Error("Duplicate path");
    seen.add(f.path);
    if (
      !Number.isSafeInteger(f.size) ||
      f.size < 0 ||
      !/^[a-f0-9]{64}$/.test(f.sha256)
    )
      throw new Error("Invalid file manifest metadata");
    if (f.contentType !== expected.contentType)
      throw new Error("MIME metadata mismatch");
    if (f.cacheControl !== expected.cacheControl)
      throw new Error("Cache metadata mismatch");
  }
  if (!seen.has("index.html")) throw new Error("Missing entrypoint");
  if (digestFiles(manifest.files) !== manifest.artifactSha256)
    throw new Error("Manifest integrity mismatch");
  if (manifest.status === "ready" && manifest.provenance)
    validateRuntimeVerification(manifest.runtimeVerification, manifest);
  return manifest;
}
export async function readBundle(bundleDir) {
  const root = await realDirectory(bundleDir, "bundle directory");
  const manifestPath = path.join(root, "manifest.json");
  const info = await lstat(manifestPath);
  if (info.isSymbolicLink()) throw new Error("Symlink manifest");
  if (!info.isFile()) throw new Error("Invalid manifest file");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  validateManifest(manifest);
  if (!manifest.provenance) throw new Error("Missing build provenance");
  const filesRoot = await realDirectory(
    path.join(root, "files"),
    "files directory",
  );
  const actual = await listFiles(manifest.id, filesRoot);
  const declared = manifest.files.map((item) => item.path).sort();
  if (JSON.stringify(declared) !== JSON.stringify(actual))
    throw new Error("Artifact file list mismatch");
  for (const f of manifest.files) {
    const bytes = await readFile(path.join(filesRoot, f.path));
    if (sha256(bytes) !== f.sha256 || bytes.length !== f.size)
      throw new Error(`Artifact integrity/hash mismatch: ${f.path}`);
  }
  return { manifest, root };
}
function validateExpectedIdentity(manifest) {
  for (const [field, variable, description] of [
    ["id", "GAME_EXPECTED_ID", "game identity"],
    ["sourceRevision", "GAME_EXPECTED_REVISION", "source revision"],
    ["repository", "GAME_EXPECTED_REPOSITORY", "source repository"],
    ["releaseId", "GAME_EXPECTED_RELEASE_ID", "release identity"],
  ]) {
    const expected = process.env[variable];
    if (expected !== undefined && manifest[field] !== expected)
      throw new Error(`Unexpected ${description}`);
  }
  validateGitHubBuild(manifest, false);
}
function validateRuntimeVerification(verification, manifest) {
  const { id, releaseId, sourceRevision, artifactSha256, entrypoint } =
    manifest;
  const expected = {
    status: "passed",
    id,
    releaseId,
    sourceRevision,
    artifactSha256,
    entrypoint,
    kind: "public-browser",
  };
  if (
    !verification ||
    typeof verification !== "object" ||
    Array.isArray(verification) ||
    Object.keys(verification).length !== Object.keys(expected).length ||
    Object.entries(expected).some(
      ([key, value]) =>
        !Object.hasOwn(verification, key) || verification[key] !== value,
    )
  ) {
    throw new Error("Invalid public browser verification for this release");
  }
  return expected;
}
async function transferFiles(files, transfer) {
  for (let start = 0; start < files.length; start += transferConcurrency) {
    const batch = files.slice(start, start + transferConcurrency);
    const results = await Promise.allSettled(batch.map(transfer));
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  }
}
function cacheDirectives(header) {
  return (header ?? "")
    .toLowerCase()
    .split(",")
    .map((directive) => directive.trim().replace(/\s*=\s*/g, "="))
    .sort()
    .join(",");
}
async function verifyPublicFile(base, f, fetchImpl, retryDelayMs) {
  const url = new URL(
    f.path.split("/").map(encodeURIComponent).join("/"),
    base,
  );
  const maxAttempts = 5;
  let response;
  let bytes;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      response = await fetchImpl(url.href, {
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
      if (
        ((response.status >= 500 && response.status < 600) ||
          response.status === 429) &&
        attempt + 1 < maxAttempts
      ) {
        await response.body?.cancel?.().catch(() => {});
        await new Promise((resolve) =>
          setTimeout(resolve, retryDelayMs * 2 ** attempt),
        );
        continue;
      }
      if (response.status !== 200) {
        await response.body?.cancel?.().catch(() => {});
        break;
      }
      bytes = new Uint8Array(await response.arrayBuffer());
      break;
    } catch (error) {
      if (attempt + 1 >= maxAttempts) {
        throw new Error(
          `Public integrity fetch failed (${error.message}): ${f.path}`,
          { cause: error },
        );
      }
      await new Promise((resolve) =>
        setTimeout(resolve, retryDelayMs * 2 ** attempt),
      );
    }
  }
  if (response.status !== 200)
    throw new Error(`Public integrity HTTP ${response.status}: ${f.path}`);
  const contentType = response.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (contentType !== f.contentType.split(";")[0])
    throw new Error(`Public MIME mismatch: ${f.path}`);
  if (
    cacheDirectives(response.headers.get("cache-control")) !==
    cacheDirectives(f.cacheControl)
  )
    throw new Error(`Public cache metadata mismatch: ${f.path}`);
  if (bytes.length !== f.size || sha256(bytes) !== f.sha256)
    throw new Error(`Public integrity mismatch: ${f.path}`);
}
async function verifyPublicFiles(manifest, fetchImpl, retryDelayMs = 1000) {
  const base = new URL(".", manifest.entrypoint);
  await transferFiles(manifest.files, (f) =>
    verifyPublicFile(base, f, fetchImpl, retryDelayMs),
  );
}
export async function uploadRelease({
  bundleDir,
  client,
  fetchImpl = fetch,
  retryDelayMs = 1000,
}) {
  const { manifest, root } = await readBundle(bundleDir);
  validateExpectedIdentity(manifest);
  const { bucket, basePath, files } = manifest;
  const prefix = basePath.slice(1);
  client ??= await s3Client();
  if ((await client.list({ bucket, prefix })).length)
    throw new Error(`Release exists: ${prefix}`);
  const upload = async (f) =>
    client.put({
      bucket,
      key: prefix + f.path,
      body: await readFile(path.join(root, "files", f.path)),
      contentType: f.contentType,
      cacheControl: f.cacheControl,
      ifNoneMatch: "*",
    });
  const isHtml = (file) => path.extname(file.path).toLowerCase() === ".html";
  await transferFiles(
    files.filter((file) => !isHtml(file)),
    upload,
  );
  await transferFiles(files.filter(isHtml), upload);
  await verifyPublicFiles(manifest, fetchImpl, retryDelayMs);
  return manifest;
}
export async function finalizeRelease({
  bundleDir,
  client,
  verification,
  fetchImpl = fetch,
  retryDelayMs = 1000,
}) {
  const { manifest } = await readBundle(bundleDir);
  validateExpectedIdentity(manifest);
  const runtimeVerification = validateRuntimeVerification(
    verification,
    manifest,
  );
  await verifyPublicFiles(manifest, fetchImpl, retryDelayMs);
  const receipt = {
    ...manifest,
    status: "ready",
    verifiedAt: new Date().toISOString(),
    runtimeVerification,
  };
  client ??= await s3Client();
  await client.put({
    bucket: manifest.bucket,
    key: `${manifest.basePath.slice(1)}release.json`,
    body: JSON.stringify(receipt, null, 2) + "\n",
    contentType: "application/json",
    cacheControl: immutable,
    ifNoneMatch: "*",
  });
  return receipt;
}
async function s3Client() {
  const { S3Client, ListObjectsV2Command, PutObjectCommand } =
    await import("@aws-sdk/client-s3");
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!/^[a-f0-9]{32}$/.test(account || ""))
    throw new Error("CLOUDFLARE_ACCOUNT_ID required");
  const client = new S3Client({
    region: "auto",
    endpoint: `https://${account}.r2.cloudflarestorage.com`,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return {
    list: async ({ bucket, prefix }) =>
      (
        await client.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: prefix,
            MaxKeys: 1,
          }),
        )
      ).Contents || [],
    put: ({ bucket, key, body, contentType, cacheControl, ifNoneMatch }) =>
      client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: cacheControl,
          IfNoneMatch: ifNoneMatch,
        }),
      ),
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  try {
    const [command, input, output] = process.argv.slice(2);
    if (command === "package") {
      const game = JSON.parse(await readFile(input));
      const manifest = createManifest({
        game,
        releaseId: process.env.GAME_RELEASE_ID,
        sourceRevision: process.env.GAME_SOURCE_REVISION,
      });
      validateGitHubBuild(manifest, true);
      console.log(
        JSON.stringify(
          await packageBundle(
            {
              sourceDir: path.resolve(
                path.dirname(input),
                "..",
                game.outputDir,
              ),
              outputDir: output,
            },
            manifest,
          ),
        ),
      );
    } else if (command === "upload" || command === "finalize") {
      const bundleDir = input;
      const release =
        command === "upload"
          ? await uploadRelease({ bundleDir })
          : await finalizeRelease({
              bundleDir,
              verification: JSON.parse(await readFile(output, "utf8")),
            });
      console.log(
        JSON.stringify({
          id: release.id,
          releaseId: release.releaseId,
          entrypoint: release.entrypoint,
          artifactSha256: release.artifactSha256,
          status: release.status ?? "uploaded",
        }),
      );
    } else if (command === "publish") {
      throw new Error("Use upload, live browser verification, then finalize");
    } else
      throw new Error(
        "Usage: release.mjs package game.json output | upload bundle | finalize bundle verification.json",
      );
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
