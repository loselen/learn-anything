// Reading web pages for sources: the fetcher `learn` injects into commands, and the checks on what it returns.
import pkg from "../package.json" with { type: "json" };
import { CliError } from "./commands/output.ts";
import { htmlToText } from "./html.ts";
import { pdfToText } from "./pdf.ts";

/** A web response as the commands see it. */
export interface FetchedPage {
  status: number;
  /** The Content-Type header; "" when missing. */
  contentType: string;
  /** Raw bytes for a PDF, decoded text for anything else. */
  body: string | Uint8Array;
}

/** Fetches `url`. Rejects on network errors and timeouts. Tests pass a fake. */
export type Fetch = (url: string) => Promise<FetchedPage>;

export interface FetchLimits {
  timeoutMs: number;
  /** Size limit for HTML, text and anything else that is not a PDF. */
  maxBytes: number;
  maxPdfBytes: number;
}

const MB = 1024 * 1024;
const size = (bytes: number) => (bytes % MB === 0 ? `${bytes / MB} MB` : `${bytes} bytes`);
const PDF_MAGIC = "%PDF-";

/** The media type of a Content-Type header, lowercase and without parameters. */
const mediaType = (contentType: string) => contentType.split(";")[0]?.trim().toLowerCase() ?? "";

/** A response is a PDF when its content type says so or its body starts with %PDF- (some servers send application/octet-stream). */
function isPdf(contentType: string, start: Uint8Array): boolean {
  return mediaType(contentType) === "application/pdf" || new TextDecoder().decode(start.subarray(0, PDF_MAGIC.length)) === PDF_MAGIC;
}

/** A fetcher over HTTP that follows redirects and sends no headers about the user or machine beyond its own name. */
export function createHttpFetch({ timeoutMs, maxBytes, maxPdfBytes }: FetchLimits): Fetch {
  return async (url) => {
    try {
      const response = await fetch(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": `learn-anything/${pkg.version}` },
      });
      const contentType = response.headers.get("content-type") ?? "";
      const chunks: Uint8Array[] = [];
      let length = 0;
      // Whether the body is a PDF, known once its first bytes arrive; it decides the size limit.
      let pdf: boolean | undefined;
      const limit = () => (pdf ? maxPdfBytes : maxBytes);
      const tooLarge = () => new Error(`page is larger than ${size(limit())}`);
      const decide = () => {
        pdf = isPdf(contentType, Buffer.concat(chunks));
        if (Number(response.headers.get("content-length") ?? 0) > limit()) throw tooLarge();
      };
      // Throwing out of the loop cancels the rest of the download.
      for await (const chunk of response.body ?? []) {
        chunks.push(chunk);
        length += chunk.length;
        if (pdf === undefined && length >= PDF_MAGIC.length) decide();
        if (length > limit()) throw tooLarge();
      }
      if (pdf === undefined) decide();
      const body = Buffer.concat(chunks);
      if (pdf) return { status: response.status, contentType, body: new Uint8Array(body) };
      const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? "utf-8";
      let decoder: TextDecoder;
      try {
        decoder = new TextDecoder(charset as ConstructorParameters<typeof TextDecoder>[0]);
      } catch {
        decoder = new TextDecoder("utf-8");
      }
      return { status: response.status, contentType, body: decoder.decode(body) };
    } catch (error) {
      if ((error as Error).name === "TimeoutError") throw new Error(`no answer within ${timeoutMs / 1000} s`);
      throw error;
    }
  };
}

export const httpFetch: Fetch = createHttpFetch({ timeoutMs: 15_000, maxBytes: 5 * MB, maxPdfBytes: 25 * MB });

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
  if (page.body instanceof Uint8Array) {
    let extracted: { text: string; textLength: number };
    try {
      extracted = await pdfToText(page.body);
    } catch (error) {
      throw refuse(`cannot parse the PDF (${(error as Error).message})`);
    }
    if (extracted.textLength < MIN_TEXT_LENGTH) throw refuse("no readable text (the PDF may be scanned images)");
    return extracted.text;
  }
  const type = mediaType(page.contentType);
  const isHtml = type === "text/html" || type === "application/xhtml+xml";
  if (!isHtml && type !== "text/plain") throw refuse(`content type ${type === "" ? "unknown" : type} is not HTML, plain text or PDF`);
  const text = isHtml ? htmlToText(page.body) : page.body.trim();
  if (text.length < MIN_TEXT_LENGTH) throw refuse("no readable text (the page may need JavaScript)");
  return text;
}
