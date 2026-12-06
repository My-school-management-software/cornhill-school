import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const app = JSON.parse(await readFile(join(root, "desktop/package.json"), "utf8"));
const out = join(root, "release", "main-" + app.version + "-review");
const payload = join(out, "reviewed-backend");
const dependencies = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const lock = JSON.parse(await readFile(join(root, "package-lock.json"), "utf8"));
assert.match(app.version, /^0\.1\.(?:1[6-9]|[2-9]\d)$/);
assert.equal(dependencies.build.electronVersion, dependencies.devDependencies.electron);
assert.equal(lock.packages["node_modules/electron"].version, dependencies.build.electronVersion);
assert.equal(resolve(process.argv[1]), fileURLToPath(import.meta.url));
assert.equal(process.argv.length, 2);

const entries = [];
const allowed = /\.(mjs|cjs|js|html|css|svg|png|jpg|jpeg|ico|woff2|webmanifest|sql|ps1|psm1)$/i;
async function include(path) {
  for (const entry of await readdir(join(root, path), { withFileTypes: true })) {
    const name = path + "/" + entry.name;
    if (entry.name.startsWith(".") || entry.name === "node_modules" || path.startsWith("src") && /\.test\.mjs$/.test(entry.name)) continue;
    if (entry.isDirectory()) await include(name);
    else if (entry.isFile() && allowed.test(entry.name)) entries.push(name);
    else if (entry.isSymbolicLink()) throw Error("Unexpected symbolic link in package source.");
  }
}
for (const name of ["src", "public", "migrations"]) await include(name);
for (const name of ["package.json", "package-lock.json", "desktop/validation-origin.cjs",
  "desktop/connection-policy.cjs", "desktop/certificate-policy.cjs", "desktop/certs/cornhill-main-root.pem",
  "scripts/start-local-auth.mjs", "scripts/synthetic-relay-token.mjs", "scripts/check-main-post-shutdown.mjs",
  "windows/Local-DatabaseBackup.psm1"]) entries.push(name);
assert.equal(entries.filter(name => /^migrations\/[0-9]/.test(name)).length, 143);
await mkdir(out, { recursive: true });
await mkdir(payload);
const files = [];
for (const name of entries.sort()) {
  const target = join(payload, name);
  assert.ok(!relative(payload, target).startsWith(".."));
  await mkdir(resolve(target, ".."), { recursive: true });
  const bytes = await readFile(join(root, name));
  if (/-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/.test(bytes.toString()) &&
      !/(?:certificate|local-https|private-evidence)/i.test(name)) throw Error("Unexpected private key marker in " + name);
  await cp(join(root, name), target, { errorOnExist: true, force: false });
  files.push({ file: name, sha256: createHash("sha256").update(bytes).digest("hex") });
}
const manifest = { channel: "private-main-review", version: app.version, electron: dependencies.build.electronVersion,
  expectedMigrations: 143, applyMigrations: false, files };
await writeFile(join(payload, "release-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
console.log("MAIN review backend staged. Files: " + files.length);
