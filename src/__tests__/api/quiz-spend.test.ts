import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  auth: vi.fn(), sql: vi.fn(), after: vi.fn(), generate: vi.fn(), limited: vi.fn(),
  candidates: vi.fn(), cards: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({ validateSession: mocks.auth }));
vi.mock("@/database/pgsql", () => ({ default: mocks.sql }));
vi.mock("next/server", async (original) => ({ ...await original<typeof import("next/server")>(), after: mocks.after }));
vi.mock("@/lib/rate-limiter", () => ({ checkRateLimit: mocks.limited }));
vi.mock("@/lib/quiz/select", () => ({
  resolveNoteIds: async () => ["note"],
  resolveChunkIds: async () => ["chunk"], getSessionCandidates: mocks.candidates,
  selectCards: mocks.cards, sessionCardIds: (ids: string[]) => ids,
}));
vi.mock("@/lib/quiz/exams", () => ({ loadExamPlans: vi.fn().mockResolvedValue([]) }));
vi.mock("@/lib/quiz/generate-background", () => ({ generateBatch: mocks.generate }));
import { loadExamPlans } from "@/lib/quiz/exams";
import { POST } from "@/app/api/quiz/sessions/route";
import { personalAiMessage } from "@/lib/personal-ai";
import { PersonalAiError } from "@/lib/personal-ai-keys";
const start = (maxQuestions = 10) => POST(new NextRequest("http://localhost/api/quiz/sessions", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ filterType: "all", maxQuestions }),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ user_id: crypto.randomUUID() });
  mocks.limited.mockResolvedValue(null);
  mocks.cards.mockReturnValue([]);
  mocks.candidates.mockResolvedValue({ uncoveredChunkIds: Array.from({ length: 30 }, (_, i) => `chunk-${i}`), activeChunkIds: [] });
  mocks.sql.mockImplementation(async (parts: TemplateStringsArray) => parts.join("").includes("random()")
    ? Array.from({ length: 30 }, (_, i) => ({ id: `chunk-${i}`, module_id: String(i) })) : []);
  mocks.generate.mockResolvedValue(0);
});
afterEach(async () => {
  for (const [callback] of mocks.after.mock.calls) await callback();
});
it("schedules only missing cards and ignores retries while its batch is pending", async () => {
  mocks.cards.mockReturnValue(["one", "two", "three"]);
  // the final response loads a question, which is irrelevant to the scheduled batch
  await start();
  await start();
  expect(mocks.after).toHaveBeenCalledOnce();
  const [callback] = mocks.after.mock.calls[0];
  await callback();
  expect(mocks.generate.mock.calls.map(([, ids]) => ids)).toEqual([Array.from({ length: 7 }, (_, i) => `chunk-${i}`)]);
  expect(mocks.limited).toHaveBeenCalledWith("quiz-session", expect.any(String));
});
it("still tops up a small batch when the session is already full", async () => {
  mocks.cards.mockReturnValue(Array.from({ length: 10 }, (_, i) => `card-${i}`));
  await start();
  expect(mocks.after).toHaveBeenCalledOnce();
  await mocks.after.mock.calls[0][0]();
  expect(mocks.generate.mock.calls[0][1]).toHaveLength(5);
});

it("does not let one filter's pending batch block another filter", async () => {
  const startFilter = (filterType: string, filterValue?: string[]) => POST(new NextRequest("http://localhost/api/quiz/sessions", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ filterType, ...(filterValue ? { filterValue } : {}), maxQuestions: 10 }),
  }));
  await startFilter("all");
  await startFilter("note", [crypto.randomUUID()]);
  expect(mocks.after).toHaveBeenCalledTimes(2);
});
it("stops before generation when the per-user rate limit rejects a start", async () => {
  mocks.limited.mockResolvedValue(new Response(null, { status: 429 }));
  expect((await start()).status).toBe(429);
  expect(mocks.sql).not.toHaveBeenCalled();
  expect(mocks.after).not.toHaveBeenCalled();
});

it("caps an empty session's generation pass at 25 chunks", async () => {
  expect((await start(50)).status).toBe(202);
  await mocks.after.mock.calls[0][0]();
  expect(mocks.generate.mock.calls[0][1]).toHaveLength(25);
});

it("reports an exhausted personal key while keeping existing cards playable", async () => {
  mocks.sql.mockImplementation(async (parts: TemplateStringsArray) =>
    parts.join("").includes("SELECT ai_service")
      ? [{ ai_service: null, openrouter_key: "fixture", openrouter_key_error: 402, openrouter_key_verified_at: new Date() }]
      : [],
  );

  const unavailable = await start();
  expect(unavailable.status).toBe(402);
  expect(await unavailable.json()).toMatchObject({ error: personalAiMessage("openrouter", 402) });

  mocks.cards.mockReturnValue(["existing-card"]);
  const existing = await start();
  expect(existing.status).toBe(201);
  expect(await existing.json()).toMatchObject({
    cardIds: ["existing-card"],
    generationWarning: personalAiMessage("openrouter", 402),
  });
  expect(mocks.after).not.toHaveBeenCalled();
});

it("tells the next poll why a background pass made nothing, unless the service was switched since", async () => {
  mocks.auth.mockResolvedValue({ user_id: crypto.randomUUID() });
  let service = "openai";
  const query = mocks.sql.getMockImplementation();
  mocks.sql.mockImplementation(async (parts: TemplateStringsArray) => parts.join("").includes("SELECT ai_service")
    ? [{ ai_service: service, openai_key: "fixture", anthropic_key: "fixture" }] : query?.(parts));
  mocks.generate.mockImplementation(async (_user, _ids, onFailure) => {
    onFailure(new PersonalAiError("openai", "limited"));
    return 0;
  });
  const failPass = async () => {
    expect((await start()).status).toBe(202);
    await mocks.after.mock.lastCall?.[0]();
  };
  await failPass();
  expect(await (await start()).json()).toMatchObject({ error: personalAiMessage("openai", "limited") });
  await failPass();
  service = "anthropic";
  expect((await start()).status).toBe(202);
});

it("passes today's exam work to selection in the requested time zone", async () => {
  const now = new Date('2026-10-06T23:30:00Z');
  vi.useFakeTimers();
  vi.setSystemTime(now);
  try {
    vi.mocked(loadExamPlans).mockResolvedValueOnce([{
      id: 'exam', name: 'Exam', exam_at: '2026-10-10T12:00:00Z',
      created_at: '2026-10-01T00:00:00Z', canvas_course_id: null, study_map_id: null, note_ids: null, estimated_hours: null,
      daysLeft: 4, weighted: false, futureCardIds: ['today', 'tomorrow'],
      plan: { total: 2, unallocated: 0, impossible: false, days: [
        { date: '2026-10-07', cardIds: ['today'], normal: 0, extra: 1 },
        { date: '2026-10-08', cardIds: ['tomorrow'], normal: 0, extra: 1 },
      ] },
    }]);
    await POST(new NextRequest('http://localhost/api/quiz/sessions?tz=Europe%2FDublin', {
      method: 'POST', body: JSON.stringify({ filterType: 'all' }),
    }));
    expect(mocks.candidates).toHaveBeenCalledWith(expect.any(String), ['chunk'], now, ['note'], new Set(['today']), new Set(['today', 'tomorrow']));
  } finally { vi.useRealTimers(); }
});
