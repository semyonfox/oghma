import { describe, expect, it } from "vitest";
import {
  canvasHtmlToMarkdown,
  cleanCourseName,
  stripHtmlToText,
} from "@/lib/canvas/content-formatting";

describe("Canvas content formatting", () => {
  it.each([
    ["2526-CT2109", "2526-CT2109 Software Engineering 1", undefined, { title: "CT2109-Software-Engineering-1", academicYear: "2526" }],
    ["CT2109", "CT2109: Software Engineering", { name: "2025/2026" }, { title: "CT2109-Software-Engineering", academicYear: "2526" }],
    [undefined, undefined, { name: "2025-26" }, { title: "Untitled-Course", academicYear: "2526" }],
  ])("formats course names and academic years", (courseCode, courseName, term, expected) => {
    expect(cleanCourseName(courseCode, courseName, term)).toEqual(expected);
  });

  it("converts Canvas HTML into the existing text format", () => {
    expect(stripHtmlToText("<h1>Week &amp; one</h1><p>Read<br>this</p><ul><li>First</li><li>Second</li></ul>")).toBe(
      "## Week & one\n\nRead\nthis\n\n- First\n- Second",
    );
  });

  it("decodes numeric and typographic entities without double-decoding", () => {
    expect(stripHtmlToText("<p>It&#8217;s due &ndash; Friday&#x2026; &amp;lt;b&amp;gt; &bogus; &#0;</p>")).toBe(
      "It\u2019s due \u2013 Friday\u2026 &lt;b&gt; &bogus; &#0;",
    );
  });
});


describe("Canvas HTML to Markdown", () => {
  it("preserves heading levels, paragraphs and ordered lists with nested items", () => {
    const html = `<h3>Worked example</h3>
      <p>Read the <strong>proof</strong>.</p>
      <p>Then try these.</p>
      <ol start="3"><li>Draw<ul><li>A graph</li></ul></li><li>Count</li></ol>`;

    expect(canvasHtmlToMarkdown(html)).toBe([
      "### Worked example", "", "Read the **proof**.", "", "Then try these.", "",
      "3. Draw", "", "   - A graph", "4. Count",
    ].join("\n"));
  });

  it("preserves tables, safe relative links and literal code", () => {
    const html = '<table><tr><th>Topic</th><th>Notes</th></tr><tr><td>Sets | maps</td>'
      + '<td><a href="/courses/2/pages/guide">Guide</a></td></tr></table>'
      + '<pre><code class="language-python">if x &lt; 2:\n    print(`x`)\n\n\n    print(x)</code></pre>'
      + '<p>Use <code>a`b</code>.</p>';

    expect(canvasHtmlToMarkdown(html, "https://canvas.example.test/api/v1")).toBe([
      "| Topic | Notes |", "| --- | --- |",
      "| Sets \\| maps | [Guide](<https://canvas.example.test/courses/2/pages/guide>) |", "",
      "```python", "if x < 2:", "    print(`x`)", "", "", "    print(x)", "```", "",
      "Use ``a`b``.",
    ].join("\n"));
  });

  it("keeps Canvas equation markup and removes active HTML and unsafe link targets", () => {
    const html = '<p>Value <img class="equation_image" src="/equation_images/x" '
      + 'data-equation-content="x^2" alt="x^2">. '
      + '<a href="jav&#x61;script:alert(1)" onclick="alert(1)">Unsafe</a> '
      + '&lt;img src=x onerror=alert(1)&gt;</p><script>leak()</script>'
      + '<span data-latex="x = 2" display="block"></span>';

    expect(canvasHtmlToMarkdown(html)).toBe(
      "Value $x^2$. Unsafe &lt;img src=x onerror=alert(1)>\n\n$$\nx = 2\n$$",
    );
  });
});
