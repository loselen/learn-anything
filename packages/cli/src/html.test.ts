import { describe, expect, test } from "bun:test";
import { decodeEntities, htmlToText } from "./html.ts";

describe("htmlToText", () => {
  test("one line per block, inline markup joined, whitespace collapsed", () => {
    const html = `<html><head><title>T</title></head><body>
      <h1>Sets</h1><p>A <em>set</em> is a
        collection.<br>Next line</p><ul><li>one</li><li>two</li></ul></body></html>`;
    expect(htmlToText(html)).toBe("Sets\nA set is a collection.\nNext line\none\ntwo");
  });

  test("drops scripts, styles, comments and other hidden content", () => {
    const html = `<p>kept</p><script>if (a < b) document.write("</p>x")</script><style>p{}</style>
      <!-- note --><noscript>Enable JavaScript</noscript><svg><text>chart</text></svg><p>also kept</p>`;
    expect(htmlToText(html)).toBe("kept\nalso kept");
  });

  test("decodes entities", () => {
    expect(htmlToText("<p>Fish &amp; chips &ndash; &#8220;fresh&#x201D;&nbsp;daily &unknown;</p>")).toBe("Fish & chips – “fresh” daily &unknown;");
    expect(decodeEntities("&lt;a&gt; &Amp; &#39;")).toBe("<a> & '");
  });
});
