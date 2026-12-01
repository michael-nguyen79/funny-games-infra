import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { getRelease, installGodot } from "./install-godot.mjs";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function zip(directory, archive) {
  const result = spawnSync("zip", ["-qr", archive, "."], {
    cwd: directory,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  return readFile(archive);
}

async function fixture(t, version = "3.6.2") {
  const root = await mkdtemp(path.join(tmpdir(), "fg-godot-installer-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = path.join(root, "editor-source");
  const templates = path.join(root, "template-source");
  const web = path.join(root, "web-source");
  await mkdir(source);
  await mkdir(path.join(templates, "templates"), { recursive: true });
  await mkdir(web);
  const engine = Buffer.from("trusted synthetic Linux engine\n");
  await writeFile(path.join(source, "GodotLinux"), engine);
  await writeFile(path.join(source, "private-source.txt"), "must not install");
  await writeFile(
    path.join(web, "index.html"),
    "synthetic web export template",
  );
  const inner = await zip(web, path.join(root, "web.zip"));
  const names = version.startsWith("3")
    ? ["webassembly_release.zip", "webassembly_debug.zip"]
    : ["web_nothreads_release.zip", "web_nothreads_debug.zip"];
  for (const name of names)
    await writeFile(path.join(templates, "templates", name), inner);
  await writeFile(
    path.join(templates, "templates/android.apk"),
    "not a Web template",
  );
  const editorZip = await zip(source, path.join(root, "engine.zip"));
  const templateZip = await zip(templates, path.join(root, "templates.tpz"));
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    if (req.url === "/engine.zip") res.end(editorZip);
    else if (req.url === "/templates.tpz") res.end(templateZip);
    else {
      res.writeHead(404);
      res.end("missing");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const templateRoot = version.startsWith("3")
    ? `editor_data/templates/${version}.stable`
    : `editor_data/export_templates/${version}.stable`;
  const release = {
    version,
    archives: [
      {
        url: `${origin}/engine.zip`,
        sha256: sha256(editorZip),
        files: [
          { member: "GodotLinux", path: "godot", sha256: sha256(engine) },
        ],
      },
      {
        url: `${origin}/templates.tpz`,
        sha256: sha256(templateZip),
        files: names.map((name) => ({
          member: `templates/${name}`,
          path: `${templateRoot}/${name}`,
          sha256: sha256(inner),
        })),
      },
    ],
  };
  return { root, release, requests, engine, inner, templateRoot, names };
}

for (const version of ["3.6.2", "4.7.2"]) {
  test(`installs only the pinned ${version} engine and Web templates, then validates cache without downloads`, async (t) => {
    const f = await fixture(t, version);
    const directory = path.join(f.root, "installed");
    const bin = await installGodot(f.release, directory);
    assert.equal(bin, path.join(directory, "godot"));
    assert.deepEqual(await readFile(bin), f.engine);
    assert.equal((await lstat(bin)).mode & 0o777, 0o755);
    assert.equal(await readFile(path.join(directory, "._sc_"), "utf8"), "");
    for (const name of f.names)
      assert.deepEqual(
        await readFile(path.join(directory, f.templateRoot, name)),
        f.inner,
      );
    assert.deepEqual(
      (await readdir(path.join(directory, f.templateRoot))).sort(),
      [...f.names].sort(),
    );
    assert.deepEqual((await readdir(directory)).sort(), [
      "._sc_",
      "editor_data",
      "godot",
    ]);
    assert.deepEqual(f.requests, ["/engine.zip", "/templates.tpz"]);
    assert.equal(await installGodot(f.release, directory), bin);
    assert.equal(f.requests.length, 2);
  });
}

test("rejects unsupported CLI versions before creating output or writing GITHUB_ENV", async (t) => {
  assert.throws(() => getRelease("4.8"), /Unsupported Godot version/);
  const root = await mkdtemp(path.join(tmpdir(), "fg-godot-unsupported-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const envFile = path.join(root, "github-env");
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./install-godot.mjs", import.meta.url)),
      "4.8",
      path.join(root, "installed"),
    ],
    { encoding: "utf8", env: { ...process.env, GITHUB_ENV: envFile } },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unsupported Godot version/);
  assert.deepEqual(await readdir(root), []);
});

test("rejects an archive checksum mismatch before extraction and removes only its own staging files", async (t) => {
  const f = await fixture(t);
  f.release.archives[0].sha256 = "0".repeat(64);
  const directory = path.join(f.root, "installed");
  await assert.rejects(
    installGodot(f.release, directory),
    /archive.*checksum/i,
  );
  await assert.rejects(lstat(directory), { code: "ENOENT" });
  assert.equal(
    (await readdir(f.root)).some((name) => name.startsWith(".godot-install-")),
    false,
  );
  assert.deepEqual(f.requests, ["/engine.zip"]);
});

test("rejects a pinned extracted-file mismatch without publishing a partial installation", async (t) => {
  const f = await fixture(t);
  f.release.archives[1].files[0].sha256 = "0".repeat(64);
  const directory = path.join(f.root, "installed");
  await assert.rejects(installGodot(f.release, directory), /file.*checksum/i);
  await assert.rejects(lstat(directory), { code: "ENOENT" });
});

test("rejects corrupted cached engine and template bytes without deleting or redownloading them", async (t) => {
  const f = await fixture(t);
  const directory = path.join(f.root, "installed");
  await installGodot(f.release, directory);
  for (const file of [
    "godot",
    "._sc_",
    ...f.names.map((name) => `${f.templateRoot}/${name}`),
  ]) {
    const target = path.join(directory, file);
    const original = await readFile(target);
    await writeFile(target, "tampered cache");
    await assert.rejects(
      installGodot(f.release, directory),
      /cache.*checksum/i,
    );
    assert.equal(await readFile(target, "utf8"), "tampered cache");
    assert.equal(f.requests.length, 2);
    await writeFile(target, original);
  }
});

test("rejects unexpected cached files and symlinks and never removes existing user data", async (t) => {
  const f = await fixture(t);
  const directory = path.join(f.root, "installed");
  await installGodot(f.release, directory);
  const extra = path.join(directory, "keep-my-file.txt");
  await writeFile(extra, "user data");
  await assert.rejects(installGodot(f.release, directory), /Unexpected cache/);
  assert.equal(await readFile(extra, "utf8"), "user data");
  await rm(extra);
  const bin = path.join(directory, "godot");
  await rm(bin);
  const outside = path.join(f.root, "outside");
  await writeFile(outside, f.engine);
  await symlink(outside, bin);
  await assert.rejects(
    installGodot(f.release, directory),
    /symlink|regular file/i,
  );
  assert.deepEqual(await readFile(outside), f.engine);
  assert.equal(f.requests.length, 2);
});

test("rejects non-executable cached engines instead of silently repairing cache", async (t) => {
  const f = await fixture(t);
  const directory = path.join(f.root, "installed");
  const bin = await installGodot(f.release, directory);
  await chmod(bin, 0o644);
  await assert.rejects(installGodot(f.release, directory), /executable/i);
  assert.equal((await lstat(bin)).mode & 0o777, 0o644);
});

test("rejects unsafe pinned output paths before downloading", async (t) => {
  const f = await fixture(t);
  f.release.archives[0].files[0].path = "../outside";
  await assert.rejects(
    installGodot(f.release, path.join(f.root, "installed")),
    /Invalid.*path/,
  );
  assert.deepEqual(f.requests, []);
});

test("supports engine-only installations and does not download unused template archives", async (t) => {
  const f = await fixture(t, "4.7");
  f.release.archives = [f.release.archives[0]];
  const directory = path.join(f.root, "installed");
  await mkdir(directory);
  await installGodot(f.release, directory);
  assert.deepEqual((await readdir(directory)).sort(), ["._sc_", "godot"]);
  assert.deepEqual(f.requests, ["/engine.zip"]);
  const pinned = getRelease("4.7");
  assert.equal(pinned.archives.length, 1);
});
