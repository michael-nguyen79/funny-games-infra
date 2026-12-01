import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  appendFile,
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";

const catalog = JSON.parse(
  await readFile(new URL("./godot-releases.json", import.meta.url), "utf8"),
);
const emptySha256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export function getRelease(version) {
  if (!Object.hasOwn(catalog.releases, version))
    throw new Error(`Unsupported Godot version: ${version}`);
  return structuredClone(catalog.releases[version]);
}

function validPath(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !/[^A-Za-z0-9_./-]/.test(value) &&
    value.split("/").every((part) => part && part !== "." && part !== "..")
  );
}

function expectedFiles(release) {
  if (!release || !/^\d+\.\d+(?:\.\d+)?$/.test(release.version))
    throw new Error("Invalid Godot release version");
  if (!Array.isArray(release.archives) || !release.archives.length)
    throw new Error("Godot release must pin its archives");
  const files = new Map([["._sc_", emptySha256]]);
  for (const archive of release.archives) {
    const url = new URL(archive.url);
    if (
      url.username ||
      url.password ||
      (url.protocol !== "https:" &&
        !(
          url.protocol === "http:" &&
          ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
        ))
    )
      throw new Error("Godot archives require HTTPS or a loopback HTTP mirror");
    if (!/^[a-f0-9]{64}$/.test(archive.sha256))
      throw new Error("Invalid Godot archive SHA-256 pin");
    if (!Array.isArray(archive.files) || !archive.files.length)
      throw new Error("Godot archive must pin its extracted files");
    for (const file of archive.files) {
      if (!validPath(file.member) || !validPath(file.path))
        throw new Error("Invalid Godot archive member or installed file path");
      if (!/^[a-f0-9]{64}$/.test(file.sha256) || files.has(file.path))
        throw new Error("Invalid or duplicate Godot installed file pin");
      files.set(file.path, file.sha256);
    }
  }
  if (!files.has("godot")) throw new Error("Godot release must pin its engine");
  for (const file of files.keys())
    for (const other of files.keys())
      if (other.startsWith(`${file}/`))
        throw new Error("Conflicting Godot installed file paths");
  return files;
}

async function fileHash(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function verifyInstallation(directory, expected, label) {
  const directories = new Set();
  for (const file of expected.keys()) {
    const parts = file.split("/");
    for (let count = 1; count < parts.length; count++)
      directories.add(parts.slice(0, count).join("/"));
  }
  const found = new Set();
  async function walk(relative = "") {
    for (const name of await readdir(path.join(directory, relative))) {
      const file = relative ? `${relative}/${name}` : name;
      const absolute = path.join(directory, file);
      const info = await lstat(absolute);
      if (info.isSymbolicLink())
        throw new Error(`${label} contains a symlink: ${file}`);
      if (info.isDirectory()) {
        if (!directories.has(file))
          throw new Error(
            `Unexpected ${label.toLowerCase()} directory: ${file}`,
          );
        await walk(file);
      } else {
        if (!info.isFile())
          throw new Error(`${label} entry is not a regular file: ${file}`);
        if (!expected.has(file))
          throw new Error(`Unexpected ${label.toLowerCase()} file: ${file}`);
        if ((await fileHash(absolute)) !== expected.get(file))
          throw new Error(`${label} file checksum mismatch: ${file}`);
        if (file === "godot" && !(info.mode & 0o111))
          throw new Error(`${label} Godot engine is not executable`);
        found.add(file);
      }
    }
  }
  await walk();
  for (const file of expected.keys())
    if (!found.has(file))
      throw new Error(`${label} is missing pinned file: ${file}`);
}

function hashStream(hash) {
  return new Transform({
    transform(chunk, encoding, callback) {
      hash.update(chunk);
      callback(null, chunk);
    },
  });
}

async function download(archive, output) {
  const response = await fetch(archive.url, {
    signal: AbortSignal.timeout(20 * 60 * 1000),
  });
  if (!response.ok || !response.body)
    throw new Error(`Godot archive download failed: HTTP ${response.status}`);
  const hash = createHash("sha256");
  await pipeline(
    Readable.fromWeb(response.body),
    hashStream(hash),
    createWriteStream(output, { flags: "wx", mode: 0o600 }),
  );
  if (hash.digest("hex") !== archive.sha256)
    throw new Error("Godot archive checksum mismatch; extraction refused");
}

async function extractFile(archive, file, destination) {
  const output = path.join(destination, file.path);
  await mkdir(path.dirname(output), { recursive: true });
  // Stream only an exact pinned member. Archive paths and symlinks never become filesystem paths.
  const child = spawn("unzip", ["-p", archive, file.member], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk.toString()).slice(-8192);
  });
  const completion = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0
        ? resolve()
        : reject(
            new Error(`Godot archive extraction failed (${code}): ${stderr}`),
          ),
    );
  });
  const hash = createHash("sha256");
  const transfer = pipeline(
    child.stdout,
    hashStream(hash),
    createWriteStream(output, { flags: "wx", mode: 0o600 }),
  ).catch((error) => {
    child.kill();
    throw error;
  });
  const results = await Promise.allSettled([completion, transfer]);
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
  if (hash.digest("hex") !== file.sha256)
    throw new Error(`Godot extracted file checksum mismatch: ${file.path}`);
  await chmod(output, file.path === "godot" ? 0o755 : 0o644);
}

// The caller supplies trusted release pins; the CLI selects only the checked-in catalog.
export async function installGodot(release, directory) {
  const expected = expectedFiles(release);
  if (
    typeof directory !== "string" ||
    !directory ||
    /[\x00-\x1f\x7f]/.test(directory)
  )
    throw new Error("Invalid Godot installation directory");
  const destination = path.resolve(directory);
  let existing;
  try {
    existing = await lstat(destination);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (existing) {
    if (!existing.isDirectory() || existing.isSymbolicLink())
      throw new Error("Godot cache must be a real directory, not a symlink");
    if ((await readdir(destination)).length) {
      await verifyInstallation(destination, expected, "Cache");
      return path.join(destination, "godot");
    }
  }
  await mkdir(path.dirname(destination), { recursive: true });
  const stage = await mkdtemp(
    path.join(path.dirname(destination), ".godot-install-"),
  );
  try {
    const installation = path.join(stage, "installed");
    await mkdir(installation);
    await writeFile(path.join(installation, "._sc_"), "", {
      mode: 0o644,
      flag: "wx",
    });
    for (const [index, archive] of release.archives.entries()) {
      const archivePath = path.join(stage, `archive-${index}.zip`);
      await download(archive, archivePath);
      for (const file of archive.files)
        await extractFile(archivePath, file, installation);
      await rm(archivePath);
    }
    await verifyInstallation(installation, expected, "Installed");
    await rename(installation, destination);
    return path.join(destination, "godot");
  } finally {
    // This directory was created by this invocation. Never remove an existing cache or caller directory.
    await rm(stage, { recursive: true, force: true });
  }
}

async function main() {
  const [version, directory, ...extra] = process.argv.slice(2);
  if (!version || !directory || extra.length)
    throw new Error("Usage: node tools/install-godot.mjs VERSION DIRECTORY");
  const bin = await installGodot(getRelease(version), directory);
  if (process.env.GITHUB_ENV)
    await appendFile(process.env.GITHUB_ENV, `GODOT_BIN=${bin}\n`);
  console.log(`GODOT_BIN=${bin}`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
)
  await main();
