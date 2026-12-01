// Quote checks against a source's saved page text.
import type { Edge, Store } from "@learn-anything/core";
import { decodeEntities } from "./html.ts";

/** Text as compared for quotes: entities decoded, lowercase, curly quotes and long dashes made plain, all whitespace one space. */
export function normaliseText(text: string): string {
  return decodeEntities(text)
    .toLowerCase()
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Whether `quote` appears in `pageText` once both are normalised the same way. */
export function quoteInText(pageText: string, quote: string): boolean {
  return normaliseText(pageText).includes(normaliseText(quote));
}

/** A sourced edge is verified when its quote appears in its source's saved text; derived on every read, never stored. */
export function edgeVerified(store: Store, edge: Edge): boolean {
  const quote = edge.evidence?.quote ?? null;
  const pageText = edge.evidence == null ? null : (store.getSource(edge.evidence.sourceId)?.pageText ?? null);
  return quote !== null && pageText !== null && quoteInText(pageText, quote);
}
