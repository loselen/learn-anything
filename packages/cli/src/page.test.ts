// The real fetcher against a local server; tests never reach the network.
import { afterAll, describe, expect, test } from "bun:test";
import { VERSION } from "./cli.ts";
import { pdf } from "./commands/test-helpers.ts";
import { createHttpFetch } from "./page.ts";

const PDF = pdf(["A short page."]);
/** Bytes that start like a PDF, padded to `length`. */
const pdfOfLength = (length: number) => Buffer.concat([PDF, Buffer.alloc(length - PDF.length, " ")]);

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/page") return new Response(`<p>ua=${req.headers.get("user-agent")}</p>`, { headers: { "content-type": "text/html; charset=utf-8" } });
    if (path === "/moved") return Response.redirect("/page", 301);
    if (path === "/missing") return new Response("gone", { status: 404, headers: { "content-type": "text/plain" } });
    if (path === "/big") return new Response("x".repeat(2000), { headers: { "content-type": "text/plain" } });
    if (path === "/doc.pdf") return new Response(PDF, { headers: { "content-type": "application/pdf" } });
    if (path === "/download") return new Response(PDF, { headers: { "content-type": "application/octet-stream" } });
    if (path === "/pdf-1500") return new Response(pdfOfLength(1500), { headers: { "content-type": "application/octet-stream" } });
    if (path === "/pdf-2500") return new Response(pdfOfLength(2500), { headers: { "content-type": "application/pdf" } });
    if (path === "/pdf-2500-streamed") {
      const bytes = pdfOfLength(2500);
      return new Response(new ReadableStream({ start(c) { c.enqueue(bytes.subarray(0, 1000)); c.enqueue(bytes.subarray(1000)); c.close(); } }));
    }
    if (path === "/slow") {
      await Bun.sleep(500);
      return new Response("late", { headers: { "content-type": "text/plain" } });
    }
    return new Response("?", { status: 500 });
  },
});
afterAll(() => server.stop(true));

const fetchPage = createHttpFetch({ timeoutMs: 100, maxBytes: 1000, maxPdfBytes: 2000 });
const url = (path: string) => `http://localhost:${server.port}${path}`;

describe("httpFetch", () => {
  test("follows redirects and names itself learn-anything/<version>", async () => {
    expect(await fetchPage(url("/moved"))).toEqual({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: `<p>ua=learn-anything/${VERSION}</p>`,
    });
  });

  test("returns HTTP errors as a status for the caller to refuse", async () => {
    expect(await fetchPage(url("/missing"))).toMatchObject({ status: 404, body: "gone" });
  });

  test("rejects pages over the size limit and slow pages", async () => {
    await expect(fetchPage(url("/big"))).rejects.toThrow("page is larger than 1000 bytes");
    await expect(fetchPage(url("/slow"))).rejects.toThrow("no answer within 0.1 s");
  });

  test("returns a PDF as bytes, by content type or by a body starting with %PDF-", async () => {
    expect(await fetchPage(url("/doc.pdf"))).toEqual({ status: 200, contentType: "application/pdf", body: PDF });
    expect(await fetchPage(url("/download"))).toEqual({ status: 200, contentType: "application/octet-stream", body: PDF });
  });

  test("allows PDFs up to their own size limit", async () => {
    expect((await fetchPage(url("/pdf-1500"))).body).toEqual(pdfOfLength(1500));
    await expect(fetchPage(url("/pdf-2500"))).rejects.toThrow("page is larger than 2000 bytes");
    await expect(fetchPage(url("/pdf-2500-streamed"))).rejects.toThrow("page is larger than 2000 bytes");
  });
});
