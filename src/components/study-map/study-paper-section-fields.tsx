import type { ExamQuestion, ExamSection } from "@/lib/study-map/types";
import { buttonClass, inputClass, SourceQuote } from "./study-exam-parts";

interface PaperSectionFieldsProps {
  section: ExamSection;
  questions: ExamQuestion[];
  answerCount: string;
  answerHelpId: string;
  disabled: boolean;
  onChange: (patch: Partial<ExamSection>) => void;
  onAnswerCountChange: (value: string) => void;
}

/** one section of the paper editor: its choice rule and the whole questions it covers */
export default function PaperSectionFields({
  section,
  questions,
  answerCount,
  answerHelpId,
  disabled,
  onChange,
  onAnswerCountChange,
}: PaperSectionFieldsProps) {
  return (
    <fieldset
      disabled={disabled}
      className="space-y-3 rounded-radius-lg border border-border-subtle p-4"
    >
      <legend className="px-1 text-sm font-semibold text-text">
        {section.name}
      </legend>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <label className="space-y-1 text-sm text-text-secondary">
          Section name
          <input
            className={inputClass}
            value={section.name}
            maxLength={160}
            onChange={(event) => onChange({ name: event.target.value })}
          />
        </label>
        <label className="space-y-1 text-sm text-text-secondary">
          Section ID
          <input
            className={inputClass}
            value={section.id}
            maxLength={80}
            onChange={(event) => onChange({ id: event.target.value })}
          />
        </label>
        <label className="space-y-1 text-sm text-text-secondary">
          Questions to answer
          <input
            className={inputClass}
            type="number"
            min={1}
            max={200}
            value={answerCount}
            placeholder="Unknown"
            aria-describedby={answerHelpId}
            onChange={(event) => onAnswerCountChange(event.target.value)}
          />
        </label>
      </div>
      <p
        id={answerHelpId}
        className="text-xs text-text-tertiary"
      >
        {section.questionIds.length} question references in this section.
        To answer all, enter that count after checking the source.
      </p>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-text-secondary">
        {section.instructions || "No instructions extracted."}
      </p>
      {section.source ? (
        <SourceQuote source={section.source} />
      ) : (
        <p className="text-sm text-text-secondary">
          Choice-rule source passage missing. Reanalyse to recover the
          printed instruction before approval.
        </p>
      )}
      <div>
        <p className="mb-1 text-sm font-medium text-text">
          Whole questions in this section
        </p>
        <div className="flex flex-wrap gap-x-4">
          {questions
            .filter((question) => question.parentId === null)
            .map((question, position) => (
              <label
                key={`${question.id}-${position}`}
                className="flex min-h-11 items-center gap-2 text-sm text-text-secondary"
              >
                <input
                  type="checkbox"
                  className="size-4 accent-accent"
                  checked={section.questionIds.includes(question.id)}
                  onChange={(event) =>
                    onChange({
                      questionIds: event.target.checked
                        ? [
                            ...new Set([
                              ...section.questionIds,
                              question.id,
                            ]),
                          ]
                        : section.questionIds.filter(
                            (questionId) => questionId !== question.id,
                          ),
                    })
                  }
                />
                {question.label}
              </label>
            ))}
        </div>
        {section.questionIds
          .filter(
            (questionId) =>
              !questions.some(
                (question) =>
                  question.id === questionId &&
                  question.parentId === null,
              ),
          )
          .map((questionId, position) => (
            <button
              type="button"
              key={`${questionId}-${position}`}
              className={`${buttonClass} mt-1 mr-2`}
              onClick={() =>
                onChange({
                  questionIds: section.questionIds.filter(
                    (value) => value !== questionId,
                  ),
                })
              }
            >
              Remove invalid reference {questionId}
            </button>
          ))}
      </div>
    </fieldset>
  );
}
