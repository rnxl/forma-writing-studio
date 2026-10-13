import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const project = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(project, "static-dist");
await build({ configFile: resolve(project, "vite.static.config.ts") });

// Commit deployable browser files at the repository root for no-build hosts.
// Keep older hashed assets available for tabs opened before an update.
const assets = await readdir(resolve(output, "assets"));
if (!assets.length || assets.some(name => !/^[\w.-]+\.(?:js|css|wasm)$/.test(name))) {
  throw new Error("Unexpected static assets; review the build before publishing.");
}
const html = await readFile(resolve(output, "index.html"), "utf8");
if (/\b(?:src|href)=["'][^"']*\.(?:tsx?|jsx)(?:[?"'])/.test(html)) {
  throw new Error("Static HTML must not reference uncompiled source files.");
}
for (const name of assets) {
  const destination = resolve(project, "assets", name);
  await mkdir(dirname(destination), { recursive: true });
  await cp(resolve(output, "assets", name), destination);
}
for (const name of ["favicon.svg", "_headers"]) {
  await cp(resolve(output, name), resolve(project, name));
}
// Write HTML last so its asset references are already present.
await writeFile(resolve(project, "index.html"), html);
console.log(`Static site ready: repository root and static-dist/ (${assets.length} assets).`);
