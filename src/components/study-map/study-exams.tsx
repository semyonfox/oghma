"use client";

import { AiError } from "@/components/ai/ai-error";
import { userMessage } from "@/lib/user-message";
import { useState } from "react";
import type { z } from "zod";
import { summariseExamCorpus } from "@/lib/study-map/exam-stats";
import type { paperUpdateSchema, StudyMapSnapshot } from "@/lib/study-map/types";
import { buttonClass, inputClass, marks } from "./study-exam-parts";
import PaperEditor from "./study-paper-editor";

interface StudyExamsProps {
  snapshot: StudyMapSnapshot;
  onAnalyse: (noteId: string) => Promise<void>;
  onSavePaper: (input: z.infer<typeof paperUpdateSchema>) => Promise<void>;
}

export default function StudyExams({
  snapshot,
  onAnalyse,
  onSavePaper,
}: StudyExamsProps) {
  const versions = [
    ...new Set(snapshot.papers.map((paper) => paper.structure.syllabusVersion)),
  ].sort();
  const [version, setVersion] = useState(versions[0] ?? "");
  const selectedVersion = versions.includes(version)
    ? version
    : (versions[0] ?? "");
  const selectedPapers = snapshot.papers.filter(
    (paper) => paper.structure.syllabusVersion === selectedVersion,
  );
  const summary = summariseExamCorpus(
    selectedPapers,
    snapshot.map.topics,
    snapshot.map.taxonomyVersion,
    selectedVersion,
  );
  const [showBounds, setShowBounds] = useState(false);
  const [openedPapers, setOpenedPapers] = useState<string[]>([]);
  const [analysing, setAnalysing] = useState<string[]>([]);
  const [messages, setMessages] = useState<
    Record<string, { error: boolean; text: string }>
  >({});
  const unanalysed = snapshot.materials.filter(
    (material) =>
      material.kind === "past_paper" &&
      !snapshot.papers.some((paper) => paper.noteId === material.noteId),
  );
  const queued = new Set(
    snapshot.jobs
      .filter(
        (job) =>
          job.kind === "paper" &&
          (job.state === "pending" || job.state === "running"),
      )
      .map((job) => job.noteId),
  );
  const failedJobs = new Map(
    snapshot.jobs
      .filter(
        (job) =>
          job.kind === "paper" && job.state === "failed" && job.noteId !== null,
      )
      .map((job) => [job.noteId, job.error]),
  );

  async function analyse(noteId: string) {
    setAnalysing((current) => [...current, noteId]);
    setMessages((current) => {
      const next = { ...current };
      delete next[noteId];
      return next;
    });
    await onAnalyse(noteId).then(
      () =>
        setMessages((current) => ({
          ...current,
          [noteId]: {
            error: false,
            text: "Analysis requested. Review the extracted paper when it is ready.",
          },
        })),
      (cause: unknown) =>
        setMessages((current) => ({
          ...current,
          [noteId]: {
            error: true,
            text:
              userMessage(cause, "Analysis failed. Try again."),
          },
        })),
    );
    setAnalysing((current) => current.filter((id) => id !== noteId));
  }

  function analysisButton(noteId: string, reanalyse: boolean) {
    const busy = analysing.includes(noteId) || queued.has(noteId);
    return (
      <button
        type="button"
        className={buttonClass}
        disabled={busy || !snapshot.provider.generationReady}
        onClick={() => void analyse(noteId)}
      >
        {busy ? "Analysing…" : reanalyse ? "Reanalyse" : "Analyse paper"}
      </button>
    );
  }

  function analysisMessage(noteId: string) {
    const message = messages[noteId];
    const jobError = failedJobs.get(noteId);
    return message ? (
      <p
        role={message.error ? "alert" : "status"}
        className={`mt-2 text-sm ${message.error ? "text-error-700 dark:text-error-400" : "text-text-secondary"}`}
      >
        {message.text}
      </p>
    ) : jobError && !queued.has(noteId) ? (
      <p role="alert" className="mt-2 text-sm text-error-700 dark:text-error-300">
        Analysis failed: <AiError message={jobError} />
      </p>
    ) : null;
  }

  return (
    <div className="space-y-6 text-text">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="font-serif text-xl font-semibold tracking-tight">
            Past paper coverage
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-text-secondary">
            See what appeared in the papers you have uploaded. Coverage uses
            approved, current papers from one syllabus version. It describes
            this collection, not what will appear in your next exam.
          </p>
        </div>
        <label className="min-w-48 space-y-1 text-sm text-text-secondary">
          Syllabus version
          <select
            className={inputClass}
            value={selectedVersion}
            disabled={versions.length === 0}
            onChange={(event) => setVersion(event.target.value)}
          >
            {versions.length === 0 && (
              <option value="">No analysed papers</option>
            )}
            {versions.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!snapshot.provider.generationReady && (
        <p className="rounded-radius-lg border border-border-subtle bg-surface p-4 text-sm text-text-secondary">
          Paper analysis is unavailable until a generation provider is
          configured. You can still review and edit existing analyses.
        </p>
      )}
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {[
          ["Analysed", summary.paperCount],
          ["Reviewed", summary.reviewedCount],
          ["Eligible", summary.eligibleCount],
          ["Unreviewed", summary.unreviewedCount],
          ["Unresolved", summary.unresolvedCount],
          ["Duplicates", summary.duplicateCount],
        ].map(([label, count]) => (
          <div
            key={label}
            className="rounded-radius-lg border border-border-subtle bg-surface p-4"
          >
            <dt className="text-xs text-text-secondary">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">
              {count}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs leading-relaxed text-text-tertiary">
        Counts above cover {selectedVersion || "the selected syllabus"}.
        Reviewed includes papers excluded as unresolved or duplicate. Only
        eligible papers contribute to the topic table.{" "}
        {snapshot.papers.length - selectedPapers.length} analysed papers belong
        to other syllabus versions. {unanalysed.length} past-paper materials
        await analysis.
      </p>
      {summary.issues.length > 0 && (
        <ul className="list-disc space-y-1 rounded-radius-lg border border-border-subtle py-3 pl-8 pr-4 text-sm text-text-secondary">
          {summary.issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}

      <section
        className="overflow-hidden rounded-radius-xl border border-border-subtle"
        aria-label="Historical topic coverage"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 bg-surface px-4 py-3">
          <h3 className="text-base font-semibold">Topic coverage</h3>
          <label className="flex min-h-11 items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              className="size-4 accent-accent"
              checked={showBounds}
              onChange={(event) => setShowBounds(event.target.checked)}
            />
            Show choice bounds
          </label>
        </div>
        {summary.eligibleCount === 0 ? (
          <p className="p-5 text-sm leading-relaxed text-text-secondary">
            No eligible papers for this syllabus version yet. Analyse a paper,
            correct the extraction and approve it to start comparing historical
            coverage.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <caption className="sr-only">
                Historical coverage across {summary.eligibleCount} eligible
                papers for {selectedVersion}
              </caption>
              <thead className="border-y border-border-subtle text-xs text-text-secondary">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Topic
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Paper frequency
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Exclusive printed marks
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Shared printed marks
                  </th>
                  {showBounds && (
                    <th scope="col" className="px-4 py-3 font-medium">
                      Answerable marks range
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {summary.topics.map((topic) => (
                  <tr key={topic.topicId} className="hover:bg-surface">
                    <th scope="row" className="px-4 py-3 font-medium">
                      {topic.name}
                    </th>
                    <td className="px-4 py-3 tabular-nums">
                      {topic.paperCount}/{summary.eligibleCount}{" "}
                      <span className="text-text-secondary">
                        · {Math.round(topic.paperFrequencyPercent ?? 0)}%
                      </span>
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {marks(topic.exclusiveMarks)}
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {marks(topic.sharedMarks)}
                    </td>
                    {showBounds && (
                      <td className="px-4 py-3 tabular-nums">
                        {topic.minAnswerableMarks === null ||
                        topic.maxAnswerableMarks === null
                          ? "Unknown"
                          : `${marks(topic.minAnswerableMarks)} to ${marks(topic.maxAnswerableMarks)}`}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-border-subtle px-4 py-3 text-xs leading-relaxed text-text-secondary">
          Shared marks are not additive across topics. A multi-topic question
          contributes its full marks to each assigned topic. Choice bounds show
          the minimum and maximum available under the recorded answer rules,
          summed across eligible papers. They are not a score or a measure of
          your understanding.
        </p>
      </section>

      <section aria-label="Papers to analyse and review" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-lg font-semibold tracking-tight">
            Paper library
          </h3>
          <p className="text-xs text-text-tertiary">
            {snapshot.papers.length + unanalysed.length} papers across all
            syllabus versions
          </p>
        </div>
        {snapshot.papers.length === 0 && unanalysed.length === 0 && (
          <p className="rounded-radius-lg border border-border-subtle p-5 text-sm text-text-secondary">
            Add a past paper in Materials, set its kind to Past paper, then
            analyse it here.
          </p>
        )}
        {unanalysed.map((material) => (
          <article
            key={material.noteId}
            className="rounded-radius-xl border border-border-subtle p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="break-words font-medium">{material.title}</h4>
                <p className="mt-1 text-xs text-text-tertiary">
                  Awaiting analysis · syllabus version not known
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href={`/notes/${material.noteId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonClass}
                >
                  Open original note
                </a>
                {analysisButton(material.noteId, false)}
              </div>
            </div>
            {analysisMessage(material.noteId)}
          </article>
        ))}
        {snapshot.papers.map((paper) => {
          const metric = summary.papers.find(
            (item) => item.noteId === paper.noteId,
          );
          const outsideVersion =
            paper.structure.syllabusVersion !== selectedVersion;
          const stale = paper.sourceHash !== paper.currentHash;
          const paperStatus = stale
            ? "Source changed"
            : outsideVersion
              ? "Other syllabus version"
              : metric?.status === "eligible"
                ? "Eligible"
                : metric?.status === "duplicate"
                  ? "Duplicate"
                  : metric?.status === "unresolved"
                    ? "Unresolved"
                    : "Unreviewed";
          return (
            <article
              key={paper.noteId}
              className="overflow-hidden rounded-radius-xl border border-border-subtle"
            >
              <details
                onToggle={(event) => {
                  if (event.currentTarget.open)
                    setOpenedPapers((current) =>
                      current.includes(paper.noteId)
                        ? current
                        : [...current, paper.noteId],
                    );
                }}
              >
                <summary className="min-h-11 cursor-pointer p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent">
                  <span className="ml-1 font-medium">{paper.title}</span>
                  <span className="ml-3 inline-block rounded-radius-sm bg-surface px-2 py-1 text-xs text-text-secondary">
                    {paperStatus}
                  </span>
                  <span className="mt-1 block pl-5 text-xs text-text-tertiary">
                    {paper.structure.year} · {paper.structure.sitting} ·{" "}
                    {paper.structure.syllabusVersion} ·{" "}
                    {paper.reviewed ? "Reviewed" : "Review required"}
                  </span>
                </summary>
                {metric?.duplicateOf && (
                  <p className="px-4 pb-3 text-sm text-text-secondary">
                    This source matches another upload and is counted once.{" "}
                    <a
                      className="text-accent underline underline-offset-4 hover:text-accent-hover"
                      href={`/notes/${metric.duplicateOf}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open the counted source
                    </a>
                    .
                  </p>
                )}
                {openedPapers.includes(paper.noteId) && (
                  <PaperEditor
                    key={`${paper.sourceHash}:${paper.currentHash}:${paper.taxonomyVersion}:${paper.reviewed}:${JSON.stringify(paper.structure)}`}
                    paper={paper}
                    snapshot={snapshot}
                    onSavePaper={onSavePaper}
                    busy={
                      analysing.includes(paper.noteId) ||
                      queued.has(paper.noteId)
                    }
                  />
                )}
              </details>
              <div className="border-t border-border-subtle px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  {analysisButton(paper.noteId, true)}
                  <p className="text-xs text-text-tertiary">
                    Reanalysis replaces this analysis with a new, unreviewed
                    extraction.
                  </p>
                </div>
                {analysisMessage(paper.noteId)}
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}
