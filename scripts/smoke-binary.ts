// Checks that a compiled `learn` binary still reads PDFs.
// Usage: bun scripts/smoke-binary.ts dist/learn
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function pdf(pages: string[]): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const [i, text] of pages.entries()) {
    const stream = text === "" ? "" : `BT /F1 12 Tf 72 720 Td (${text.replace(/[\\()]/g, "\\$&")}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [i, body] of objects.entries()) {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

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
