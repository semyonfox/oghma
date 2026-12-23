import { readFile } from "node:fs/promises";
import path from "node:path";
import { isRecord, paperFromFilename, safePath, type Paper, type Rules } from "./catalogue.ts";
import { errorMessage, parseJson, writeAtomic } from "./files.ts";
import { extractPaper, type ExtractedPaper } from "./pdf.ts";
import { verifyLocal, yearDirectory } from "./pdf-store.ts";

const EXTRACTION_NOTE =
  "Text comes from the PDF text layer via pdftotext; no OCR was run. Question boundaries, marks and topics are heuristic matches on that text, and equations, tables and diagrams may be garbled or missing. Check against the source PDF.";

export async function extractSelected(
  root: string,
  papers: Paper[],
  rules: Rules,
): Promise<{ extracted: number; warnings: Record<string, string[]> }> {
  const topics = Object.entries(rules.topics).map(([name, keywords]) => ({
    name,
    patterns: keywords.map(keywordPattern),
  }));
  const warnings: Record<string, string[]> = {};
  let extracted = 0;

  for (const paper of papers) {
    const localPath = paper.localPath;
    if (localPath === undefined || !(await verifyLocal(root, paper))) {
      warnings[paper.id] = [
        "No verified local PDF (missing or hash mismatch); import or download it first",
      ];
      continue;
    }

    let result: ExtractedPaper;
    try {
      result = await extractPaper(safePath(root, localPath));
    } catch (error) {
      // earlier output for this paper, if any, is left as it was
      warnings[paper.id] = [
        `Extraction failed, previous results kept: ${errorMessage(error)}`,
      ];
      continue;
    }

    const questions = result.questions.map((question) => ({
      number: question.number,
      pageStart: question.pageStart,
      pageEnd: question.pageEnd,
      ...(question.marks !== undefined
        ? { marksOnHeading: question.marks }
        : {}),
      topics: [
        ...new Set([
          ...question.topics,
          ...topics
            .filter((topic) =>
              topic.patterns.some((pattern) => pattern.test(question.text)),
            )
            .map((topic) => topic.name),
        ]),
      ],
      text: question.text,
    }));

    const output = {
      // keep catalogue titles and source links alongside the filename metadata
      paper: {
        id: paper.id,
        filename: paper.filename,
        moduleCode: paper.moduleCode,
        academicYear: paper.academicYear,
        component: paper.component,
        sitting: paper.sitting,
        period: paper.period,
        title: paper.title,
        ...(paper.url !== undefined ? { url: stripQuery(paper.url) } : {}),
        sourcePdf: localPath,
        sha256: paper.sha256,
      },
      extraction: {
        tool: "pdftotext -layout",
        ocr: false,
        extractedAt: new Date().toISOString(),
        note: EXTRACTION_NOTE,
      },
      warnings: result.warnings,
      pages: result.pages,
      questions,
    };

    const base = extractedBase(paper);
    await writeAtomic(
      safePath(root, `${base}.json`),
      `${JSON.stringify(output, null, 2)}\n`,
    );
    await writeAtomic(
      safePath(root, `${base}.txt`),
      plainText(output.paper, result),
    );
    await writeAtomic(
      safePath(root, `${base}.md`),
      markdown(output.paper, result, questions),
    );

    paper.extractedPath = `${base}.json`;
    extracted += 1;
    if (result.warnings.length > 0) {
      warnings[paper.id] = result.warnings;
    }
  }

  return { extracted, warnings };
}

interface OutputPaper {
  filename: string;
  moduleCode: string;
  academicYear: string;
  component: string;
  sitting: string;
  period: string;
  title: string;
  sourcePdf: string;
}

interface OutputQuestion {
  number: string;
  pageStart: number;
  pageEnd: number;
  marksOnHeading?: number;
  topics: string[];
  text: string;
}

function plainText(paper: OutputPaper, result: ExtractedPaper): string {
  const header = [
    `${paper.moduleCode} ${paper.academicYear} component ${paper.component} sitting ${paper.sitting} period ${paper.period}`,
    ...(paper.title !== "" ? [paper.title] : []),
    `source: ${paper.sourcePdf}`,
    EXTRACTION_NOTE,
  ];
  const pages = result.pages.map(
    (page) => `--- page ${page.number} ---\n${page.text}`,
  );
  return `${[...header, "", ...pages].join("\n")}\n`;
}

function sourceLink(sourcePdf: string): string {
  return path.posix.relative(
    path.posix.dirname(sourcePdf.replace(/^papers\//, "extracted/")),
    sourcePdf,
  );
}

function markdown(
  paper: OutputPaper,
  result: ExtractedPaper,
  questions: OutputQuestion[],
): string {
  const lines = [
    `# ${paper.moduleCode} ${paper.academicYear}`,
    "",
    ...(paper.title !== "" ? [paper.title, ""] : []),
    `- Component ${paper.component}, sitting ${paper.sitting}, period ${paper.period}`,
    `- [Source PDF](${sourceLink(paper.sourcePdf)})`,
    `- ${result.pages.length} pages, ${questions.length} question headings found`,
    "",
    `> ${EXTRACTION_NOTE}`,
    "",
  ];

  if (result.warnings.length > 0) {
    lines.push(
      "## Warnings",
      "",
      ...result.warnings.map((warning) => `- ${warning}`),
      "",
    );
  }

  for (const question of questions) {
    const pages =
      question.pageStart === question.pageEnd
        ? `page ${question.pageStart}`
        : `pages ${question.pageStart}-${question.pageEnd}`;
    const details = [
      pages,
      ...(question.marksOnHeading !== undefined
        ? [`${question.marksOnHeading} marks on heading`]
        : []),
      ...(question.topics.length > 0
        ? [`topics: ${question.topics.join(", ")}`]
        : []),
    ];
    const fence = codeFence(question.text);
    lines.push(
      `## Question ${question.number}`,
      "",
      details.join(" · "),
      "",
      `[Source page ${question.pageStart}](${sourceLink(paper.sourcePdf)}#page=${question.pageStart})`,
      "",
      `${fence}text`,
      question.text,
      fence,
      "",
    );
  }

  return lines.join("\n");
}

// longer than any backtick run in the text so layout text can't close the block early
function codeFence(text: string): string {
  const longest = Math.max(
    0,
    ...[...text.matchAll(/`+/g)].map((match) => match[0].length),
  );
  return "`".repeat(Math.max(3, longest + 1));
}

function keywordPattern(keyword: string): RegExp {
  const escaped = keyword
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    // layout text can wrap or pad a phrase
    .replace(/\s+/g, "\\s+");
  const start = /^\w/.test(keyword.trim()) ? "\\b" : "";
  const end = /\w$/.test(keyword.trim()) ? "\\b" : "";
  return new RegExp(`${start}${escaped}${end}`, "i");
}

// query strings can carry session tokens, so extracted output only keeps the address
function stripQuery(value: string): string {
  const url = new URL(value);
  url.search = "";
  url.hash = "";
  return url.toString();
}

function extractedBase(paper: Paper): string {
  const canonical = paperFromFilename(paper.filename);
  return path.posix.join(
    "extracted",
    canonical.moduleCode,
    yearDirectory(canonical),
    ...(paper.archiveId
      ? [paper.archiveId + (paper.language === "ga" ? "-ga" : "")]
      : []),
    canonical.filename.slice(0, -".pdf".length),
  );
}

export interface QuestionResult {
  paperId: string;
  moduleCode: string;
  academicYear: string;
  sitting: string;
  number: string;
  pageStart: number;
  pageEnd: number;
  text: string;
  topics: string[];
  sourcePdf: string;
  marksOnHeading?: number;
}

export async function readQuestions(
  root: string,
  papers: Paper[],
  text?: string,
  topic?: string,
): Promise<QuestionResult[]> {
  const results: QuestionResult[] = [];
  for (const paper of papers) {
    if (!paper.extractedPath || !paper.localPath) continue;
    const filename = safePath(root, paper.extractedPath);
    const data = parseJson(await readFile(filename, "utf8"), filename);
    if (!isRecord(data) || !Array.isArray(data.questions))
      throw new Error(`Invalid question export: ${filename}`);
    for (const q of data.questions) {
      if (
        !isRecord(q) ||
        typeof q.number !== "string" ||
        typeof q.text !== "string" ||
        typeof q.pageStart !== "number" ||
        !Number.isInteger(q.pageStart) ||
        q.pageStart < 1 ||
        typeof q.pageEnd !== "number" ||
        !Number.isInteger(q.pageEnd) ||
        q.pageEnd < q.pageStart ||
        !Array.isArray(q.topics) ||
        !q.topics.every((t): t is string => typeof t === "string") ||
        (q.marksOnHeading !== undefined &&
          (typeof q.marksOnHeading !== "number" ||
            !Number.isFinite(q.marksOnHeading)))
      )
        throw new Error(`Invalid question in ${filename}`);
      if (text && !q.text.toLowerCase().includes(text.toLowerCase())) continue;
      if (
        topic &&
        !q.topics.some((t) => t.toLowerCase() === topic.toLowerCase())
      )
        continue;
      results.push({
        paperId: paper.id,
        moduleCode: paper.moduleCode,
        academicYear: paper.academicYear,
        sitting: paper.sitting,
        number: q.number,
        pageStart: q.pageStart,
        pageEnd: q.pageEnd,
        text: q.text,
        topics: q.topics,
        sourcePdf: paper.localPath,
        ...(typeof q.marksOnHeading === "number"
          ? { marksOnHeading: q.marksOnHeading }
          : {}),
      });
    }
  }
  return results;
}
