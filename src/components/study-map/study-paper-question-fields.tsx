import type { ExamQuestion, StudyTopic } from "@/lib/study-map/types";
import { buttonClass, inputClass, SourceQuote } from "./study-exam-parts";

function questionPath(
  question: ExamQuestion,
  questions: ExamQuestion[],
): string {
  const labels = [question.label];
  const seen = new Set([question.id]);
  let parentId = question.parentId;
  while (parentId !== null && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = questions.find((item) => item.id === parentId);
    if (!parent) break;
    labels.unshift(parent.label);
    parentId = parent.parentId;
  }
  return labels.join(" / ");
}

function topicPath(topic: StudyTopic, topics: StudyTopic[]): string {
  const names = [topic.name];
  const seen = new Set([topic.id]);
  let parentId = topic.parentId;
  while (parentId !== null && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = topics.find((item) => item.id === parentId);
    if (!parent) break;
    names.unshift(parent.name);
    parentId = parent.parentId;
  }
  return names.join(" / ");
}

interface PaperQuestionFieldsProps {
  question: ExamQuestion;
  index: number;
  questions: ExamQuestion[];
  topics: StudyTopic[];
  marks: string;
  disabled: boolean;
  onChange: (patch: Partial<ExamQuestion>) => void;
  onMarksChange: (value: string) => void;
}

/** one question of the paper editor: its place in the paper, marks and topics */
export default function PaperQuestionFields({
  question,
  index,
  questions,
  topics,
  marks,
  disabled,
  onChange,
  onMarksChange,
}: PaperQuestionFieldsProps) {
  return (
    <fieldset
      disabled={disabled}
      className="space-y-3 rounded-radius-lg border border-border-subtle p-4"
    >
      <legend className="px-1 text-sm font-semibold text-text">
        {questionPath(question, questions)}
      </legend>
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-text">
        {question.text}
      </p>
      <SourceQuote source={question.source} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <label className="space-y-1 text-sm text-text-secondary">
          Question label
          <input
            className={inputClass}
            value={question.label}
            maxLength={100}
            onChange={(event) =>
              onChange({ label: event.target.value })
            }
          />
        </label>
        <label className="space-y-1 text-sm text-text-secondary">
          Question ID
          <input
            className={inputClass}
            value={question.id}
            maxLength={80}
            onChange={(event) =>
              onChange({ id: event.target.value })
            }
          />
        </label>
        <label className="space-y-1 text-sm text-text-secondary">
          Parent question
          <select
            className={inputClass}
            value={question.parentId ?? ""}
            onChange={(event) =>
              onChange({
                parentId: event.target.value || null,
              })
            }
          >
            <option value="">Whole question</option>
            {question.parentId !== null &&
              !questions.some(
                (item) => item.id === question.parentId,
              ) && (
                <option value={question.parentId}>
                  Missing parent {question.parentId}
                </option>
              )}
            {questions
              .filter((item, position) => position !== index)
              .map((item, position) => (
                <option key={`${item.id}-${position}`} value={item.id}>
                  {item.label} · {item.id}
                </option>
              ))}
          </select>
        </label>
        <label className="space-y-1 text-sm text-text-secondary">
          Printed marks
          <input
            className={inputClass}
            type="number"
            min={0}
            max={10000}
            step="any"
            placeholder="Unknown"
            value={marks}
            onChange={(event) => onMarksChange(event.target.value)}
          />
        </label>
        <label className="space-y-1 text-sm text-text-secondary">
          Question style
          <input
            className={inputClass}
            maxLength={100}
            value={question.style}
            placeholder="Calculation, essay, proof…"
            onChange={(event) =>
              onChange({ style: event.target.value })
            }
          />
        </label>
      </div>
      <div className="grid gap-x-4 sm:grid-cols-2 xl:grid-cols-3">
        {topics.map((topic) => (
          <label
            key={topic.id}
            className="flex min-h-11 items-center gap-2 py-2 text-sm text-text-secondary"
          >
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-accent"
              checked={question.topicIds.includes(topic.id)}
              onChange={(event) =>
                onChange({
                  topicIds: event.target.checked
                    ? [...new Set([...question.topicIds, topic.id])]
                    : question.topicIds.filter(
                        (topicId) => topicId !== topic.id,
                      ),
                })
              }
            />
            {topicPath(topic, topics)}
          </label>
        ))}
      </div>
      {question.topicIds
        .filter((topicId) => !topics.some((topic) => topic.id === topicId))
        .map((topicId, position) => (
          <button
            type="button"
            key={`${topicId}-${position}`}
            className={buttonClass}
            onClick={() =>
              onChange({
                topicIds: question.topicIds.filter(
                  (value) => value !== topicId,
                ),
              })
            }
          >
            Remove missing topic {topicId}
          </button>
        ))}
    </fieldset>
  );
}
