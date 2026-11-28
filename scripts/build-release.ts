// Cross-compiles the learn CLI for every release target into dist/release/, plus SHA256SUMS.
import { $ } from "bun";
import { mkdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";

const ENTRY = "packages/cli/src/main.ts";
const OUT_DIR = "dist/release";
const TARGETS = [
  { os: "linux", arch: "x64" },
  { os: "linux", arch: "arm64" },
  { os: "darwin", arch: "x64" },
  { os: "darwin", arch: "arm64" },
  { os: "windows", arch: "x64" },
] as const;

await rm(OUT_DIR, { recursive: true, force: true });
await mkdir(OUT_DIR, { recursive: true });

const files: string[] = [];
for (const { os, arch } of TARGETS) {
  const outfile = join(OUT_DIR, `learn-${os}-${arch}${os === "windows" ? ".exe" : ""}`);
  console.log(`building ${outfile}`);
  await $`bun build --compile --target=bun-${os}-${arch} ${ENTRY} --outfile ${outfile}`.quiet();
  files.push(outfile);
}

const lines: string[] = [];
for (const file of files) {
  const hash = new Bun.CryptoHasher("sha256").update(await Bun.file(file).arrayBuffer()).digest("hex");
  lines.push(`${hash}  ${basename(file)}`);
}
await Bun.write(join(OUT_DIR, "SHA256SUMS"), `${lines.join("\n")}\n`);
console.log(`wrote ${join(OUT_DIR, "SHA256SUMS")}`);
