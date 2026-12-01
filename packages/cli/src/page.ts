// Reading web pages for sources: the fetcher `learn` injects into commands, and the checks on what it returns.
import pkg from "../package.json" with { type: "json" };
import { CliError } from "./commands/output.ts";
import { htmlToText } from "./html.ts";

/** A web response as the commands see it. */
export interface FetchedPage {
  status: number;
  /** The Content-Type header; "" when missing. */
  contentType: string;
  body: string;
}

/** Fetches `url`. Rejects on network errors and timeouts. Tests pass a fake. */
export type Fetch = (url: string) => Promise<FetchedPage>;

export interface FetchLimits {
  timeoutMs: number;
  maxBytes: number;
}

const MB = 1024 * 1024;
const size = (bytes: number) => (bytes % MB === 0 ? `${bytes / MB} MB` : `${bytes} bytes`);

/** A fetcher over HTTP that follows redirects and sends no headers about the user or machine beyond its own name. */
export function createHttpFetch({ timeoutMs, maxBytes }: FetchLimits): Fetch {
  return async (url) => {
    const tooLarge = () => new Error(`page is larger than ${size(maxBytes)}`);
    try {
      const response = await fetch(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": `learn-anything/${pkg.version}` },
      });
      if (Number(response.headers.get("content-length") ?? 0) > maxBytes) {
        await response.body?.cancel();
        throw tooLarge();
      }
      const chunks: Uint8Array[] = [];
      let length = 0;
      for await (const chunk of response.body ?? []) {
        length += chunk.length;
        if (length > maxBytes) throw tooLarge();
        chunks.push(chunk);
      }
      const contentType = response.headers.get("content-type") ?? "";
      const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? "utf-8";
      let decoder: TextDecoder;
      try {
        decoder = new TextDecoder(charset as ConstructorParameters<typeof TextDecoder>[0]);
      } catch {
        decoder = new TextDecoder("utf-8");
      }
      return { status: response.status, contentType, body: decoder.decode(Buffer.concat(chunks)) };
    } catch (error) {
      if ((error as Error).name === "TimeoutError") throw new Error(`no answer within ${timeoutMs / 1000} s`);
      throw error;
    }
  };
}

export const httpFetch: Fetch = createHttpFetch({ timeoutMs: 15_000, maxBytes: 5 * MB });

/** Pages with less text than this are taken to need JavaScript or to be a block page. */
const MIN_TEXT_LENGTH = 100;

/** Fetches `url` and returns its plain text, or refuses with a CliError naming why the page cannot be read. */
export async function readPage(fetch: Fetch, url: string): Promise<string> {
  const refuse = (why: string) => new CliError(`cannot read ${url}: ${why}; pick another source`);
  let page: FetchedPage;
  try {
    page = await fetch(url);
  } catch (error) {
    throw refuse((error as Error).message);
  }
  if (page.status >= 400) throw refuse(`HTTP ${page.status}`);
  const type = page.contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  const isHtml = type === "text/html" || type === "application/xhtml+xml";
  if (!isHtml && type !== "text/plain") throw refuse(`content type ${type === "" ? "unknown" : type} is not HTML or plain text`);
  const text = isHtml ? htmlToText(page.body) : page.body.trim();
  if (text.length < MIN_TEXT_LENGTH) throw refuse("no readable text (the page may need JavaScript)");
  return text;
}
