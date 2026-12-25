"use client";

import { userMessage } from "@/lib/user-message";
import { useId, useState } from "react";
import type { z } from "zod";
import { analyseExamStructure } from "@/lib/study-map/exam-stats";
import {
  paperUpdateSchema,
  type ExamQuestion,
  type ExamSection,
  type ExamStructure,
  type StudyMapSnapshot,
  type StudyPaper,
} from "@/lib/study-map/types";
import { buttonClass, inputClass, marks, primaryClass } from "./study-exam-parts";
import PaperQuestionFields from "./study-paper-question-fields";
import PaperSectionFields from "./study-paper-section-fields";

function numberOrUnknown(value: string): number | null {
  return value.trim() === "" ? null : Number(value);
}

export default function PaperEditor({
  paper,
  snapshot,
  onSavePaper,
  busy,
}: {
  paper: StudyPaper;
  snapshot: StudyMapSnapshot;
  onSavePaper: (input: z.infer<typeof paperUpdateSchema>) => Promise<void>;
  busy: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState<ExamStructure>(paper.structure);
  const [year, setYear] = useState(String(paper.structure.year));
  const [totalMarks, setTotalMarks] = useState(
    paper.structure.statedTotalMarks?.toString() ?? "",
  );
  const [questionMarks, setQuestionMarks] = useState(
    paper.structure.questions.map(
      (question) => question.marks?.toString() ?? "",
    ),
  );
  const [answerCounts, setAnswerCounts] = useState(
    paper.structure.sections.map(
      (section) => section.answerCount?.toString() ?? "",
    ),
  );
  const [saving, setSaving] = useState<"draft" | "approve" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  const structure: ExamStructure = {
    ...draft,
    year: Number(year),
    statedTotalMarks: numberOrUnknown(totalMarks),
    questions: draft.questions.map((question, index) => ({
      ...question,
      marks: numberOrUnknown(questionMarks[index] ?? ""),
    })),
    sections: draft.sections.map((section, index) => ({
      ...section,
      answerCount: numberOrUnknown(answerCounts[index] ?? ""),
    })),
  };
  const analysis = analyseExamStructure(structure);
  const payload = {
    noteId: paper.noteId,
    sourceHash: paper.currentHash,
    taxonomyVersion: snapshot.map.taxonomyVersion,
    reviewed: false,
    structure,
  };
  const parsed = paperUpdateSchema.safeParse(payload);
  const knownTopics = new Set(snapshot.map.topics.map((topic) => topic.id));
  const stale =
    paper.sourceHash !== paper.currentHash ||
    structure.questions.some(
      (question) => question.source.hash !== paper.currentHash,
    ) ||
    structure.sections.some(
      (section) =>
        section.source !== null && section.source.hash !== paper.currentHash,
    );
  const evidenceIssues = structure.sections.flatMap((section) =>
    section.source === null || !section.source.quote.trim()
      ? [
          `Section "${section.name}" needs a source passage for its answer rule. Reanalyse the paper to extract it.`,
        ]
      : [],
  );
  const missingTopicIssues = structure.questions
    .filter((question) =>
      question.topicIds.some((topicId) => !knownTopics.has(topicId)),
    )
    .map(
      (question) =>
        `Question "${question.label}" refers to a removed topic. Clear it or choose a current topic.`,
    );
  const issues = [
    ...new Set([
      ...analysis.issues,
      ...evidenceIssues,
      ...missingTopicIssues,
      ...(parsed.success
        ? []
        : parsed.error.issues.map(
            (issue) => {
              const field = issue.path
                .map((part) => (typeof part === "number" ? part + 1 : String(part)))
                .join(" ");
              return issue.code === "custom" ? issue.message : `Check ${field}`;
            },
          )),
      ...(stale
        ? [
            "This source changed after extraction. Reanalyse before saving or approving; source passages cannot be refreshed by editing marks.",
          ]
        : []),
    ]),
  ];
  const disabled = busy || saving !== null;
  const canApprove =
    parsed.success &&
    issues.length === 0 &&
    analysis.printedMarks !== null &&
    analysis.answerableMarks !== null &&
    confirmed;

  function changed() {
    setConfirmed(false);
    setStatus(null);
    setError(null);
  }

  function updateQuestion(index: number, patch: Partial<ExamQuestion>) {
    changed();
    setDraft((current) => ({
      ...current,
      questions: current.questions.map((question, position) =>
        position === index ? { ...question, ...patch } : question,
      ),
    }));
  }

  function updateSection(index: number, patch: Partial<ExamSection>) {
    changed();
    setDraft((current) => ({
      ...current,
      sections: current.sections.map((section, position) =>
        position === index ? { ...section, ...patch } : section,
      ),
    }));
  }

  async function save(reviewed: boolean) {
    setError(null);
    setStatus(null);
    if (stale || (reviewed && !canApprove)) return;
    const result = paperUpdateSchema.safeParse({ ...payload, reviewed });
    if (!result.success) {
      setError("Check the highlighted validation issues before saving.");
      return;
    }
    setSaving(reviewed ? "approve" : "draft");
    const saved = await onSavePaper(result.data).then(
      () => true,
      (cause: unknown) => {
        setError(
          userMessage(cause, "The paper could not be saved. Try again."),
        );
        return false;
      },
    );
    setSaving(null);
    if (saved) {
      setStatus(
        reviewed
          ? "Paper approved. Its current review can be included in historical coverage."
          : "Draft saved. This paper is excluded from coverage until approved.",
      );
    }
  }

  return (
    <div className="space-y-6 border-t border-border-subtle p-4 sm:p-5">
      <p className="max-w-2xl text-sm leading-relaxed text-text-secondary">
        Check every value against the original paper. A blank mark or answer
        count means unknown. Choosing all questions must be explicit and
        supported by the printed instructions.
      </p>
      {paper.taxonomyVersion !== snapshot.map.taxonomyVersion && (
        <p className="rounded-radius-md bg-surface p-3 text-sm text-text-secondary">
          The topic list has changed. Check the question assignments against the
          current topics before approving.
        </p>
      )}
      <fieldset
        disabled={disabled}
        className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <legend className="sr-only">Paper details</legend>
        <label className="space-y-1 text-sm text-text-secondary">
          Year
          <input
            className={inputClass}
            type="number"
            min={1900}
            max={2200}
            value={year}
            onChange={(event) => {
              changed();
              setYear(event.target.value);
            }}
          />
        </label>
        <label className="space-y-1 text-sm text-text-secondary">
          Sitting
          <input
            className={inputClass}
            maxLength={100}
            value={draft.sitting}
            onChange={(event) => {
              changed();
              setDraft({ ...draft, sitting: event.target.value });
            }}
            placeholder="Semester 1, repeat…"
          />
        </label>
        <label className="space-y-1 text-sm text-text-secondary">
          Syllabus version
          <input
            className={inputClass}
            maxLength={100}
            value={draft.syllabusVersion}
            onChange={(event) => {
              changed();
              setDraft({ ...draft, syllabusVersion: event.target.value });
            }}
            placeholder="Use the version on the paper"
          />
        </label>
        <label className="space-y-1 text-sm text-text-secondary">
          Stated total marks
          <input
            className={inputClass}
            type="number"
            min={0}
            max={10000}
            step="any"
            value={totalMarks}
            placeholder="Unknown"
            onChange={(event) => {
              changed();
              setTotalMarks(event.target.value);
            }}
          />
        </label>
      </fieldset>

      <section aria-labelledby={`${id}-sections`} className="space-y-3">
        <h4 id={`${id}-sections`} className="text-base font-semibold text-text">
          Sections and choice rules
        </h4>
        {draft.sections.map((section, index) => (
          <PaperSectionFields
            key={index}
            section={section}
            questions={draft.questions}
            answerCount={answerCounts[index] ?? ""}
            answerHelpId={`${id}-answer-help-${index}`}
            disabled={disabled}
            onChange={(patch) => updateSection(index, patch)}
            onAnswerCountChange={(value) => {
              changed();
              setAnswerCounts(
                answerCounts.map((current, position) =>
                  position === index ? value : current,
                ),
              );
            }}
          />
        ))}
      </section>

      <section aria-labelledby={`${id}-questions`} className="space-y-3">
        <h4
          id={`${id}-questions`}
          className="text-base font-semibold text-text"
        >
          Questions and topic assignments
        </h4>
        <p className="max-w-2xl text-sm text-text-secondary">
          Assign each topic independently. Multiple topics share the question's
          full marks. An unassigned subquestion inherits its nearest assigned
          parent's topics.
        </p>
        {draft.questions.map((question, index) => (
          <PaperQuestionFields
            key={index}
            question={question}
            index={index}
            questions={draft.questions}
            topics={snapshot.map.topics}
            marks={questionMarks[index] ?? ""}
            disabled={disabled}
            onChange={(patch) => updateQuestion(index, patch)}
            onMarksChange={(value) => {
              changed();
              setQuestionMarks(
                questionMarks.map((current, position) =>
                  position === index ? value : current,
                ),
              );
            }}
          />
        ))}
      </section>

      {draft.warnings.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-base font-semibold text-text">
            Extraction warnings
          </h4>
          <p className="text-sm text-text-secondary">
            Resolve these against the source before clearing them.
          </p>
          {draft.warnings.map((warning, index) => (
            <div
              key={`${warning}-${index}`}
              className="flex flex-wrap items-center justify-between gap-3 rounded-radius-md bg-surface p-3"
            >
              <p className="text-sm text-text-secondary">{warning}</p>
              <button
                type="button"
                disabled={disabled}
                className={buttonClass}
                onClick={() => {
                  changed();
                  setDraft({
                    ...draft,
                    warnings: draft.warnings.filter(
                      (_item, position) => position !== index,
                    ),
                  });
                }}
              >
                Verified and resolved
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-3 rounded-radius-lg bg-surface p-4">
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-text-secondary">
          <p>
            Printed marks{" "}
            <span className="font-semibold tabular-nums text-text">
              {marks(analysis.printedMarks)}
            </span>
          </p>
          <p>
            Answerable marks{" "}
            <span className="font-semibold tabular-nums text-text">
              {analysis.answerableMarks
                ? `${marks(analysis.answerableMarks.min)} to ${marks(analysis.answerableMarks.max)}`
                : "Unknown"}
            </span>
          </p>
        </div>
        {issues.length > 0 ? (
          <div aria-live="polite">
            <p className="mb-2 text-sm font-semibold text-text">
              Resolve {issues.length} {issues.length === 1 ? "issue" : "issues"}{" "}
              before approval
            </p>
            <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-text-secondary">
              {issues.map((issue) => (
                <li key={issue} className="break-words">
                  {issue}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-sm text-text-secondary" role="status">
            The structure is consistent. Confirm it matches the source before
            approving.
          </p>
        )}
      </div>
      <label className="flex min-h-11 items-start gap-3 py-2 text-sm leading-relaxed text-text-secondary">
        <input
          type="checkbox"
          className="mt-1 size-4 shrink-0 accent-accent"
          checked={confirmed}
          disabled={disabled || issues.length > 0}
          onChange={(event) => setConfirmed(event.target.checked)}
        />
        I checked the source, including every section's answer rule, marks and
        topic assignments.
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={
            disabled ||
            stale ||
            !parsed.success ||
            missingTopicIssues.length > 0
          }
          onClick={() => void save(false)}
        >
          {saving === "draft" ? "Saving draft…" : "Save draft"}
        </button>
        <button
          type="button"
          className={primaryClass}
          disabled={disabled || !canApprove}
          onClick={() => void save(true)}
        >
          {saving === "approve" ? "Approving…" : "Approve paper"}
        </button>
        <a
          href={`/notes/${paper.noteId}`}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClass}
        >
          Open original note
        </a>
      </div>
      {error && (
        <p role="alert" className="text-sm text-error-700 dark:text-error-300">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="text-sm text-text-secondary">
          {status}
        </p>
      )}
    </div>
  );
}
