import { z } from "zod";
import { canvasIdForBigintColumn } from "@/lib/canvas/id";

export const documentKinds = [
  "notes",
  "slides",
  "syllabus",
  "past_paper",
  "worked_example",
  "reading",
  "other",
] as const;
export const documentKindSchema = z.enum(documentKinds);
export type DocumentKind = z.infer<typeof documentKindSchema>;
const relevanceSchema = z.enum(["core", "supporting"]);
export type Relevance = z.infer<typeof relevanceSchema>;

export const sourceAnchorSchema = z
  .object({
    noteId: z.uuid(),
    field: z.enum(["content", "extracted_text"]),
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
    quote: z.string().min(1).max(8_000),
    line: z.number().int().positive(),
    page: z.number().int().positive().nullable(),
  })
  .refine(
    (value) => value.end > value.start,
    "Source end must follow its start",
  );
export type SourceAnchor = z.infer<typeof sourceAnchorSchema>;

export interface SourceDocument {
  noteId: string;
  title: string;
  text: string;
  field: "content" | "extracted_text";
  hash: string;
}

export interface SourcePassage {
  id: string;
  text: string;
  anchor: SourceAnchor;
}

export const topicSchema = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(100),
  definition: z.string().trim().min(1).max(2_000),
  includes: z.string().max(1_000).default(""),
  excludes: z.string().max(1_000).default(""),
  aliases: z.array(z.string().trim().min(1).max(100)).max(12).default([]),
  parentId: z.uuid().nullable().default(null),
  sources: z.array(sourceAnchorSchema).max(8).default([]),
  reviewed: z.boolean().default(false),
});
export type StudyTopic = z.infer<typeof topicSchema>;

/** what classification depends on; names and parents are presentation, so renaming keeps results current */
export function taxonomyMeaning(topics: StudyTopic[]): string {
  return JSON.stringify(
    topics
      .map(({ id, definition, includes, excludes, aliases, reviewed }) => ({
        id,
        definition,
        includes,
        excludes,
        aliases: [...aliases].sort(),
        reviewed,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
  );
}

const topicEvidenceSchema = z.object({
  anchor: sourceAnchorSchema,
  relevance: relevanceSchema,
  probability: z.number().min(0).max(1).nullable(),
  confidence: z.number().min(0).max(1).nullable(),
});
export const topicAssociationSchema = z.object({
  topicId: z.uuid(),
  relevance: relevanceSchema,
  probability: z.number().min(0).max(1).nullable(),
  evidence: z.array(topicEvidenceSchema).max(200),
  status: z.enum(["suggested", "accepted", "rejected"]),
  origin: z.enum(["automatic", "manual"]).default("automatic"),
});
export type TopicAssociation = z.infer<typeof topicAssociationSchema>;

/**
 * How sure Jev must be before a tag just applies. Reviewing every tag was the
 * bad part, so at or above this it counts as accepted and below it the tag is
 * dropped. Picked from the CT326 benchmark (2026-10-30, one module, 310 labelled
 * passage and topic pairs): 92% precision and 83% recall, and all six false
 * positives came from one generated index file. 0.9 reached 100% precision but
 * kept only 4 of 20 supporting tags against 10 here.
 */
export const TAG_CONFIDENCE = 0.8;

/**
 * Applies TAG_CONFIDENCE to stored classifier output, so existing maps follow it
 * without a data migration or paying to classify again. Manual tags and rejections
 * stay as they are. A model that gives no probability has nothing to judge, so its
 * tags still wait for a person.
 */
export function settleAssociations<T extends TopicAssociation>(
  associations: readonly T[],
): T[] {
  return associations.flatMap((association) => {
    if (
      association.status !== "suggested" ||
      association.origin !== "automatic" ||
      association.probability === null
    )
      return [association];
    return association.probability >= TAG_CONFIDENCE
      ? [{ ...association, status: "accepted" as const }]
      : [];
  });
}

export const storedAssociationsSchema = z
  .array(topicAssociationSchema)
  .max(80)
  .transform(settleAssociations);
export const storedLabelsSchema = z.array(z.string().max(60)).max(20);
export const materialStatusSchema = z.enum([
  "unclassified",
  "classified",
  "stale",
  "failed",
]);

export const materialOverridesSchema = z.object({
  kind: documentKindSchema.optional(),
  labels: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  topics: z
    .record(z.uuid(), z.enum(["core", "supporting", "excluded"]))
    .default({}),
  // stale picks carried past a save that didn't answer them, still waiting for review
  unreviewed: z.record(z.uuid(), relevanceSchema).optional(),
  sourceHash: z.string().default(""),
  taxonomyVersion: z.number().int().nonnegative().default(0),
});
export type MaterialOverrides = z.infer<typeof materialOverridesSchema>;

export const classificationSchema = z.object({
  kind: documentKindSchema,
  labels: z.array(z.string().max(60)).max(20),
  associations: z.array(topicAssociationSchema).max(80),
  model: z.string().max(200),
  promptVersion: z.string().max(40),
  cost: z.number().nonnegative().nullable(),
  inputTokens: z.number().int().nonnegative(),
  rawDecisions: z.array(z.unknown()).max(500),
});
export type ClassificationResult = z.infer<typeof classificationSchema>;

const cardReference = z
  .string()
  .regex(/^(note|topic|assignment):[a-f0-9-]{36}$/);
const noteReference = z.string().regex(/^note:[a-f0-9-]{36}$/);
const boardPlacementSchema = z.object({
  id: cardReference,
  x: z.number().finite().min(-100_000).max(100_000),
  y: z.number().finite().min(-100_000).max(100_000),
  pinned: z.boolean(),
  topicId: z.uuid().nullable().default(null),
});
const boardLinkSchema = z
  .object({
    id: z.uuid(),
    source: cardReference,
    target: cardReference,
    label: z.string().trim().min(1).max(80),
  })
  .refine(
    (value) => value.source !== value.target,
    "Choose two different cards",
  );
// layout 3 groups cards into topic clusters: placements are manual offsets inside the module frame and weeks override
// inferred weeks. layout 2 was the weekly grid and is only ever read, see currentBoard
export const boardSchema = z.object({
  layout: z.union([z.literal(2), z.literal(3)]).optional(),
  placements: z.array(boardPlacementSchema).max(1_000),
  weeks: z
    .record(
      z.string().regex(/^(note|assignment):[a-f0-9-]{36}$/),
      z.number().int().min(0).max(60),
    )
    .default({}),
  links: z.array(boardLinkSchema).max(1_000),
  /** exact copies the user asked to keep as their own cards */
  unfolded: z
    .array(z.string().regex(/^note:[a-f0-9-]{36}$/))
    .max(1_000)
    .optional(),
  viewport: z
    .object({
      x: z.number().finite().min(-1_000_000).max(1_000_000),
      y: z.number().finite().min(-1_000_000).max(1_000_000),
      zoom: z.number().min(0.1).max(3),
    })
    .nullable(),
});
export type StudyBoard = z.infer<typeof boardSchema>;

export const examQuestionSchema = z.object({
  id: z.string().min(1).max(80),
  parentId: z.string().max(80).nullable(),
  label: z.string().min(1).max(100),
  text: z.string().min(1).max(12_000),
  marks: z.number().nonnegative().max(10_000).nullable(),
  topicIds: z.array(z.uuid()).max(20),
  style: z.string().max(100),
  source: sourceAnchorSchema,
});
export const examSectionSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(160),
  questionIds: z.array(z.string().max(80)).min(1).max(200),
  answerCount: z.number().int().positive().max(200).nullable(),
  instructions: z.string().max(2_000),
  source: sourceAnchorSchema.nullable(),
});
export const examStructureSchema = z.object({
  year: z.number().int().min(1900).max(2200),
  sitting: z.string().trim().min(1).max(100),
  syllabusVersion: z.string().trim().min(1).max(100),
  statedTotalMarks: z.number().nonnegative().max(10_000).nullable(),
  sections: z.array(examSectionSchema).min(1).max(40),
  questions: z.array(examQuestionSchema).min(1).max(400),
  warnings: z.array(z.string().max(500)).max(40),
});
export type ExamQuestion = z.infer<typeof examQuestionSchema>;
export type ExamSection = z.infer<typeof examSectionSchema>;
export type ExamStructure = z.infer<typeof examStructureSchema>;

export const studyJobKindSchema = z.enum(["taxonomy", "classify", "paper"]);
export type StudyJobKind = z.infer<typeof studyJobKindSchema>;

export const summarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  academicYear: z.string(),
  topicCount: z.number(),
  materialCount: z.number(),
  updatedAt: z.string(),
});
export const snapshotSchema = z.object({
  map: summarySchema.extend({
    rootNoteId: z.uuid().nullable(),
    canvasCourseId: z.string().nullable(),
    syllabusNoteId: z.uuid().nullable(),
    taxonomyVersion: z.number().int(),
    version: z.number().int(),
    boardVersion: z.number().int(),
    autoClassify: z.boolean(),
    topics: topicSchema.array(),
    board: boardSchema,
  }),
  materials: z
    .object({
      noteId: z.uuid(),
      mapId: z.uuid(),
      title: z.string(),
      excerpt: z.string(),
      kind: documentKindSchema,
      labels: z.string().array(),
      associations: topicAssociationSchema.array(),
      overrides: materialOverridesSchema,
      status: materialStatusSchema,
      sourceHash: z.string(),
      currentHash: z.string(),
      taxonomyVersion: z.number().int(),
      taxonomyEvidenceStale: z.boolean().optional(),
      updatedAt: z.string(),
      classifiedAt: z.string().nullable(),
      isFile: z.boolean(),
      mimeType: z.string().nullable(),
      references: z
        .object({
          id: z.uuid(),
          title: z.string(),
          kind: z.enum(["note", "file", "embedded"]),
          relation: z.enum(["embedded", "extraction", "attachment"]),
        })
        .array(),
      /** parent folder title, used to infer the teaching week */
      folder: z.string().nullable(),
      createdAt: z.string(),
      /** arrived through a Canvas import rather than being written in OghmaNotes */
      imported: z.boolean(),
      /** sha-256 of the file bytes where the import recorded one. the only proof two files are the same */
      contentHash: z.string().nullish(),
    })
    .array(),
  assignments: z
    .object({
      id: z.uuid(),
      canvas_course_id: z.string().nullable(),
      canvas_assignment_id: z.string().nullable(),
      title: z.string(),
      description: z.string().nullable(),
      course_name: z.string().nullable(),
      course_color: z.string().nullable(),
      due_at: z.string().nullable(),
      status: z.enum(["upcoming", "in_progress", "done", "late"]),
      estimated_hours: z.number().nullable(),
      logged_hours: z.number(),
      source: z.enum(["canvas", "manual"]),
      assignment_type: z.enum(["quiz", "assignment", "manual", "unknown"]),
      submitted_at: z.string().nullable(),
      score: z.number().nullable(),
      points_possible: z.number().nullable(),
      created_at: z.string(),
      updated_at: z.string(),
      noteIds: z.uuid().array(),
    })
    .array(),
  papers: z
    .object({
      noteId: z.uuid(),
      title: z.string(),
      sourceHash: z.string(),
      currentHash: z.string(),
      taxonomyVersion: z.number().int(),
      reviewed: z.boolean(),
      structure: examStructureSchema,
    })
    .array(),
  jobs: z
    .object({
      id: z.uuid(),
      kind: studyJobKindSchema,
      noteId: z.uuid().nullable(),
      state: z.enum(["pending", "running", "completed", "failed"]),
      error: z.string().nullable(),
      createdAt: z.string(),
    })
    .array(),
  provider: z.object({
    classifier: z.enum(["jev", "generative", "mock"]),
    ready: z.boolean(),
    generationReady: z.boolean(),
  }),
});
export type StudyMapSummary = z.infer<typeof summarySchema>;
export type StudyMapSnapshot = z.infer<typeof snapshotSchema>;
export type StudyMap = StudyMapSnapshot["map"];
export type StudyMaterial = StudyMapSnapshot["materials"][number];
export type MaterialReference = StudyMaterial["references"][number];
/** an existing assignment row for the map's Canvas course, plus map materials imported from its Canvas files */
export type StudyAssignment = StudyMapSnapshot["assignments"][number];
export type StudyPaper = StudyMapSnapshot["papers"][number];
export type StudyJob = StudyMapSnapshot["jobs"][number];

/** academic years start in September, written as 2025/26 */
export function currentAcademicYear(now = new Date()): string {
  const year = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  return `${year}/${String(year + 1).slice(-2)}`;
}

export const mapCreateSchema = z.object({
  name: z.string().trim().min(1).max(160),
  academicYear: z.string().trim().min(1).max(40),
  rootNoteId: z.uuid().nullable().default(null),
  canvasCourseId: z
    .string()
    .regex(/^\d+$/)
    .max(30)
    .transform((value, context) => {
      try {
        return canvasIdForBigintColumn(value.replace(/^0+/, "") || "0", "Canvas course ID");
      } catch (error) {
        context.addIssue({
          code: "custom",
          message: error instanceof Error ? error.message : "Invalid Canvas course ID",
        });
        return z.NEVER;
      }
    })
    .nullable()
    .default(null),
  syllabusNoteId: z.uuid().nullable().default(null),
});
export const mapUpdateSchema = mapCreateSchema.extend({
  version: z.number().int().positive(),
  autoClassify: z.boolean(),
});
export const topicsUpdateSchema = z.object({
  version: z.number().int().positive(),
  topics: z.array(topicSchema).max(80),
});
export const boardUpdateSchema = z.object({
  version: z.number().int().nonnegative(),
  board: boardSchema,
});
export const materialsAddSchema = z.object({
  noteIds: z.array(z.uuid()).min(1).max(100),
});
export const materialUpdateSchema = z.object({
  noteId: z.uuid(),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  taxonomyVersion: z.number().int().positive(),
  // the tag popover only edits topics, so it leaves these out and the saved ones are kept
  kind: documentKindSchema.optional(),
  labels: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  topics: z.record(z.uuid(), z.enum(["core", "supporting", "excluded"])),
});
export const jobCreateSchema = z.object({
  kind: studyJobKindSchema,
  noteId: z.uuid().nullable().default(null),
});
export const paperUpdateSchema = z.object({
  noteId: z.uuid(),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  taxonomyVersion: z.number().int().positive(),
  reviewed: z.boolean(),
  structure: examStructureSchema,
});

export const emptyBoard = (): StudyBoard => ({
  layout: 3,
  placements: [],
  weeks: {},
  links: [],
  viewport: null,
});

/** earlier boards stored positions for other layouts; keep their links and week overrides and start the layout fresh */
export function currentBoard(board: StudyBoard): StudyBoard {
  if (board.layout === 3) return board;
  // weekly-grid positions mean nothing among topic clusters, but its links and weeks still do
  if (board.layout === 2)
    return {
      ...emptyBoard(),
      weeks: board.weeks,
      links: board.links,
      unfolded: board.unfolded,
    };
  // the drawing editor also linked topic cards, which the map no longer shows
  return {
    ...emptyBoard(),
    weeks: board.weeks,
    links: board.links.filter(
      (link) =>
        noteReference.safeParse(link.source).success &&
        noteReference.safeParse(link.target).success,
    ),
  };
}

export function hasMaterialCorrections(overrides: MaterialOverrides): boolean {
  return (
    overrides.kind !== undefined ||
    overrides.labels !== undefined ||
    Object.keys(overrides.topics).length > 0
  );
}

type CorrectedMaterial = Pick<
  StudyMaterial,
  "overrides" | "currentHash" | "taxonomyEvidenceStale"
>;

export function hasCurrentCorrections(
  material: CorrectedMaterial,
  taxonomyVersion: number,
): boolean {
  return (
    material.overrides.sourceHash === material.currentHash &&
    material.overrides.taxonomyVersion === taxonomyVersion &&
    !material.taxonomyEvidenceStale
  );
}

export function effectiveAssociations(
  material: CorrectedMaterial & Pick<StudyMaterial, "associations">,
  taxonomyVersion: number,
): TopicAssociation[] {
  const corrections = hasCurrentCorrections(material, taxonomyVersion)
    ? material.overrides.topics
    : {};
  const associations = new Map(
    material.associations.map((association) => [
      association.topicId,
      association,
    ]),
  );
  for (const [topicId, relevance] of Object.entries(corrections)) {
    if (relevance === "excluded") associations.delete(topicId);
    else
      associations.set(topicId, {
        topicId,
        relevance,
        probability: null,
        evidence: associations.get(topicId)?.evidence ?? [],
        status: "accepted",
        origin: "manual",
      });
  }
  return [...associations.values()].filter(
    (association) => association.status !== "rejected",
  );
}
