import { readFile, readdir, writeFile } from "node:fs/promises";
import { sep } from "node:path";

// Only the compiled app and packaged examples belong in the offline cache.
// Include the emitted asset names so a new deployment installs a new worker.
const [build, files, samples, worker] = await Promise.all([
  readFile(".next/BUILD_ID", "utf8"),
  readdir(".next/static", { recursive: true }),
  readdir("public/samples"),
  readFile("scripts/offline-worker.js", "utf8"),
]);
const assets = [
  ...files
    .filter((file) => /\.(js|css|woff2|webp)$/.test(file))
    .map((file) => "/_next/static/" + file.split(sep).join("/")),
  ...samples.filter((file) => file.endsWith(".webp")).map((file) => "/samples/" + file),
].sort();

const manifest = JSON.stringify({ build: build.trim(), assets });
await writeFile("public/sw.js", "self.manifest = " + manifest + ";\n" + worker);
