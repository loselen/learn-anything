// HTML to plain text for saved source pages: one line per block, no markup, entities decoded.

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”", bdquo: "„",
  hellip: "…", middot: "·", bull: "•", laquo: "«", raquo: "»", lsaquo: "‹", rsaquo: "›",
  copy: "©", reg: "®", trade: "™", deg: "°", plusmn: "±", times: "×", divide: "÷", minus: "−",
  le: "≤", ge: "≥", ne: "≠", sect: "§", para: "¶", shy: "", zwj: "", zwnj: "",
  thinsp: " ", ensp: " ", emsp: " ",
};

/** Decodes numeric entities and the common named ones; unknown entities stay as written. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[name] ?? NAMED[name.toLowerCase()] ?? whole;
  });
}

/** Elements whose content is never page text. */
const HIDDEN = ["head", "script", "style", "noscript", "template", "svg", "math", "iframe", "object", "canvas", "select", "button"];
/** Elements that start a new line. */
const BLOCK =
  "address|article|aside|blockquote|br|caption|dd|details|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|td|th|tr|ul";

/** Plain text of an HTML page: one line per block, hidden content dropped, entities decoded. */
export function htmlToText(html: string): string {
  let text = html.replace(/<!--[\s\S]*?(-->|$)/g, " ");
  for (const tag of HIDDEN) text = text.replace(new RegExp(`<${tag}\\b[\\s\\S]*?(</${tag}\\s*>|$)`, "gi"), " ");
  text = text
    .replace(/\s+/g, " ") // line breaks in the source are spaces; only blocks start lines
    .replace(new RegExp(`</?(${BLOCK})\\b[^>]*>`, "gi"), "\n")
    .replace(/<[^>]*>/g, " ");
  return decodeEntities(text)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line !== "")
    .join("\n");
}
