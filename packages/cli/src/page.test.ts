// The real fetcher against a local server; tests never reach the network.
import { afterAll, describe, expect, test } from "bun:test";
import { VERSION } from "./cli.ts";
import { createHttpFetch } from "./page.ts";

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/page") return new Response(`<p>ua=${req.headers.get("user-agent")}</p>`, { headers: { "content-type": "text/html; charset=utf-8" } });
    if (path === "/moved") return Response.redirect("/page", 301);
    if (path === "/missing") return new Response("gone", { status: 404, headers: { "content-type": "text/plain" } });
    if (path === "/big") return new Response("x".repeat(2000), { headers: { "content-type": "text/plain" } });
    if (path === "/slow") {
      await Bun.sleep(500);
      return new Response("late", { headers: { "content-type": "text/plain" } });
    }
    return new Response("?", { status: 500 });
  },
});
afterAll(() => server.stop(true));

const fetchPage = createHttpFetch({ timeoutMs: 100, maxBytes: 1000 });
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
});
