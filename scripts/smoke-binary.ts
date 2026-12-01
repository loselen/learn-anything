// Checks that a compiled `learn` binary still reads PDFs (unpdf must survive `bun build --compile`).
// Usage: bun scripts/smoke-binary.ts dist/learn
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pdf } from "../packages/cli/src/commands/test-helpers.ts";

const binary = process.argv[2];
if (binary === undefined) throw new Error("usage: bun scripts/smoke-binary.ts <path to learn binary>");

const pages = ["Fractions come before ratios in every unit of this syllabus.", "Students should already add fractions before this chapter."];
const server = Bun.serve({ port: 0, fetch: () => new Response(pdf(pages), { headers: { "content-type": "application/pdf" } }) });
const home = mkdtempSync(join(tmpdir(), "learn-smoke-"));
try {
  // Async spawn: a sync one would block this process, and the server above could not answer.
  const run = Bun.spawn([binary, "source", "read", `http://localhost:${server.port}/syllabus.pdf`], {
    env: { ...process.env, LEARN_HOME: home },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, exitCode] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
  const expected = ["[page 1]", pages[0]!, "[page 2]", pages[1]!];
  const missing = expected.filter((text) => !out.includes(text));
  if (exitCode !== 0 || missing.length > 0) {
    console.error(`binary failed to read a PDF (exit ${exitCode}); missing: ${missing.join(" | ")}\n${out}${err}`);
    process.exitCode = 1;
  } else {
    console.log("binary reads PDFs");
  }
} finally {
  server.stop();
  rmSync(home, { recursive: true, force: true });
}
