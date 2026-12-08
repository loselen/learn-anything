// Builds the Rust release binary for the current target into dist/release/, plus SHA256SUMS.
import { $ } from "bun";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";

const OUT_DIR = "dist/release";
const isWindows = process.platform === "win32";
const ext = isWindows ? ".exe" : "";
const os = isWindows ? "windows" : process.platform === "darwin" ? "darwin" : "linux";
const outfile = join(OUT_DIR, `learn-${os}-${process.arch}${ext}`);

await rm(OUT_DIR, { recursive: true, force: true });
await mkdir(OUT_DIR, { recursive: true });

console.log(`building ${outfile}`);
await $`cargo build --release`.quiet();
await copyFile(join("target", "release", `learn${ext}`), outfile);

const hash = new Bun.CryptoHasher("sha256").update(await Bun.file(outfile).arrayBuffer()).digest("hex");
await Bun.write(join(OUT_DIR, "SHA256SUMS"), `${hash}  ${basename(outfile)}\n`);
console.log(`wrote ${join(OUT_DIR, "SHA256SUMS")}`);
