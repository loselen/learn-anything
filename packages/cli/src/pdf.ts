// Turning a PDF into the plain text `learn` saves for a source.
import { extractText } from "unpdf";

/**
 * The text layer of `pdf`, with a `[page N]` line (N from 1) at the start of each page, and the length of that text
 * without the markers (a scan with no text layer gives only the markers).
 */
export async function pdfToText(pdf: Uint8Array): Promise<{ text: string; textLength: number }> {
  // A copy, because pdf.js detaches the buffer it is given.
  const { text: pages } = await extractText(new Uint8Array(pdf), { mergePages: false });
  const trimmed = pages.map((page) => page.trim());
  return {
    text: trimmed.map((page, i) => `[page ${i + 1}]\n${page}`.trim()).join("\n\n"),
    textLength: trimmed.join("").length,
  };
}
