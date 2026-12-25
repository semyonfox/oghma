import { describe, expect, it, vi } from "vitest";
import { verifyBrief } from "@/lib/canvas/assignment-file-explanation";
import { assignmentFileIds, discoverAssignmentMaterials } from "@/lib/canvas/assignment-materials";
import { normalizeCanvasCourseSelection } from "@/lib/canvas/id";
import { canvasRequestFingerprint, canonicalCanvasCourses } from "@/lib/canvas/import-runs";
vi.mock("@/database/pgsql", () => ({ default: vi.fn() }));

const base = "https://canvas.example.edu/courses/7/assignments/8";
describe("assignment materials", () => {
  it("finds deduplicated Canvas file IDs in attachments and instruction links", () => {
    expect(assignmentFileIds({ id: "8", name: "Work", attachments: [{ id: "10", display_name: "Brief.pdf" }], description: `
      <a href="/courses/7/files/10/download?download_frd=1&amp;x=1">Brief</a>
      <a href='/files/9007199254740993/preview'>Reading</a>
      <img src="/courses/7/files/12/preview" data-api-endpoint="https://canvas.example.edu/api/v1/courses/7/files/12">
      <a href="https://evil.test/courses/7/files/20">External</a>
      <a href="/courses/9/files/21">Different course</a>
      <a href="javascript:alert(1)">Unsafe</a>
      <a href="/files/9223372036854775808">Out of range</a>
    ` }, base, "7")).toEqual(["10", "9007199254740993", "12"]);
  });
  it("gets metadata through the course API and preserves restricted files", async () => {
    const getFile = vi.fn().mockResolvedValueOnce({ data: { id: "10", display_name: "Brief.pdf" }, forbidden: false }).mockResolvedValueOnce({ data: null, forbidden: true, error: "Restricted" });
    const result = await discoverAssignmentMaterials({ baseUrl: "https://canvas.example.edu/api/v1", getFile }, "7", { id: "8", name: "Work", description: '<a href="/files/10">One</a><a href="/files/11">Two</a>' });
    expect(getFile.mock.calls).toEqual([["7", "10"], ["7", "11"]]);
    expect(result.map(file => [file.id, file.unavailable])).toEqual([["10", false], ["11", true]]);
  });
  it.each([
    [{ hidden_for_user: true, url: "https://canvas.example.edu/files/10/download" }, false],
    [{ hidden_for_user: true, url: "" }, true],
    [{ locked_for_user: true, url: "https://canvas.example.edu/files/10/download" }, true],
  ])("treats %j as unavailable: %s", async (flags, unavailable) => {
    const getFile = vi.fn().mockResolvedValue({ data: { id: "10", display_name: "Brief.pdf", ...flags }, forbidden: false });
    const result = await discoverAssignmentMaterials({ baseUrl: "https://canvas.example.edu/api/v1", getFile }, "7", { id: "8", name: "Work", description: '<a href="/files/10">One</a>' });
    expect(result[0].unavailable).toBe(unavailable);
  });
  it("does not claim an empty list when Canvas is unavailable", async () => {
    await expect(discoverAssignmentMaterials({ baseUrl: "https://canvas.example.edu/api/v1", getFile: vi.fn().mockResolvedValue({ data: null, error: "Timeout", forbidden: false }) }, "7", { id: "8", name: "Work", description: '<a href="/files/10">One</a>' })).rejects.toThrow("Could not load");
  });
  it("preserves assignment scope and gives it a distinct job fingerprint", () => {
    const course = normalizeCanvasCourseSelection({ id: "7", assignmentId: "9007199254740993" });
    expect(course.assignmentId).toBe("9007199254740993");
    expect(canonicalCanvasCourses([course, course])).toEqual([course]);
    expect(canvasRequestFingerprint([course], "import")).not.toBe(canvasRequestFingerprint([normalizeCanvasCourseSelection("7")], "import"));
    expect(() => canonicalCanvasCourses([course, normalizeCanvasCourseSelection("7")])).toThrow("different assignment scopes");
  });
});

describe("assignment file explanations", () => {
  it("keeps a matching page, corrects a wrong one and drops unsupported quotes", () => {
    const brief = verifyBrief({
      summary: "Submit a poster.",
      points: [
        { text: "Make a poster.", page: 5, quote: "Submit a poster" },
        { text: "Include a key.", page: 1, quote: "Include  a\nkey" },
        { text: "Use blue.", page: 1, quote: "Use blue" },
        { text: "Use red.", page: 5, quote: "  \t " },
        { text: "Across pages.", page: 1, quote: "poster Submit" },
      ],
    }, [
      { num: 1, text: "Submit a poster" },
      { num: 5, text: "Submit a poster. Include\na\u00a0key." },
    ]);
    expect(brief.points).toEqual([
      { text: "Make a poster.", page: 5, quote: "Submit a poster" },
      { text: "Include a key.", page: 5, quote: "Include a key" },
    ]);

    const shortQuotes = verifyBrief({
      summary: "Submit a poster.",
      points: [
        { text: "Too short.", page: 1, quote: "a" },
        { text: "Still short.", page: 1, quote: "a key" },
        { text: "One word.", page: 1, quote: "Illustration" },
        { text: "Worth 40 marks.", page: 1, quote: "40 marks" },
        { text: "Use a colour poster.", page: 5, quote: "请提交一张彩色海报" },
      ],
    }, [
      { num: 1, text: "Illustration 40 marks. Draw a key." },
      { num: 5, text: "请提交一张彩色海报" },
    ]);
    expect(shortQuotes.points).toEqual([
      { text: "Worth 40 marks.", page: 1, quote: "40 marks" },
      { text: "Use a colour poster.", page: 5, quote: "请提交一张彩色海报" },
    ]);
  });
});
