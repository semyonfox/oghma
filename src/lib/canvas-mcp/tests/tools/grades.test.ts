import { describe, it, expect, vi } from "vitest";
import { gradeTools } from "../../src/tools/grades.js";
import type { CanvasClient } from "../../src/canvas/client.js";

function findTool(name: string) {
    const tool = gradeTools.find((t) => t.name === name);
    if (!tool) throw new Error(`tool ${name} not registered`);
    return tool;
}

function fakeCanvas(overrides: Partial<CanvasClient>): CanvasClient {
    return overrides as unknown as CanvasClient;
}

describe("grade tools", () => {
    const course = {
        id: "9223372036854775807", name: "Programming",
        apply_assignment_group_weights: true,
        enrollments: [{ type: "student", computed_current_score: 75 }],
    };
    const groups = [
        { id: 1, name: "Labs", group_weight: 40, assignments: [
            { id: 1, name: "Lab 1", points_possible: 30, submission: { score: 30 } },
            { id: 2, name: "Lab 2", points_possible: 10, submission: { score: 0 } },
            { id: 3, name: "Lab 3", points_possible: 20, submission: { score: 10, excused: true } },
            { id: 4, name: "Practice", points_possible: 20, omit_from_final_grade: true, submission: { score: 10 } },
        ] },
        { id: 2, name: "Exams", group_weight: 60, assignments: [
            { id: 5, name: "Exam", points_possible: 50, submission: { posted_at: null, score: 49, grade: "A" } },
            { id: 6, name: "Unpublished", published: false },
        ] },
    ];
    async function estimate(courseData: unknown, grouped: unknown = groups) {
        const tool = findTool("canvas_get_my_grade_breakdown");
        const args = tool.inputSchema.parse({
            course_id: course.id, what_if: [{ assignment_id: 5, score: 35 }],
            target_assignment_id: "5", target_percent: 70,
        });
        const result = await tool.handler(args, { canvas: fakeCanvas({
            get: vi.fn().mockResolvedValue(courseData), collectPaginated: vi.fn().mockResolvedValue(grouped),
        }) });
        return JSON.parse(result.content[0].text);
    }

    it("keeps estimates separate from released marks and redistributes empty group weights", async () => {
        const result = await estimate(course);
        expect(result).toMatchObject({
            course: { id: course.id, score: 75 }, current_percent: 72,
            target: { reachable: true, points: 34 }, estimate_restricted: null,
        });
        expect(result.groups[1].assignments).toEqual([
            expect.objectContaining({ id: "5", submission: expect.objectContaining({ score: null, grade: null }) }),
        ]);
    });

    it("applies a shared target to blank marks only, including a previously empty group", async () => {
        const tool = findTool("canvas_get_my_grade_breakdown");
        const extra = { id: 7, name: "Final", points_possible: 50 };
        const canvas = fakeCanvas({
            get: vi.fn().mockResolvedValue(course),
            collectPaginated: vi.fn().mockResolvedValue([groups[0], { ...groups[1], assignments: [...groups[1].assignments, extra] }]),
        });
        const run = async (target_percent: number, what_if: { assignment_id: string; score: number }[] = []) => {
            const args = tool.inputSchema.parse({ course_id: course.id, what_if, target_percent });
            return JSON.parse((await tool.handler(args, { canvas })).content[0].text);
        };
        expect(await run(70)).toMatchObject({
            current_percent: 75, final_percent: 30,
            target: { reachable: true, needed_percent_on_remaining: 66.7 },
        });
        expect(await run(70, [{ assignment_id: "5", score: 35 }])).toMatchObject({
            current_percent: 72, final_percent: 51,
            target: { reachable: true, needed_percent_on_remaining: 63.4 },
        });
        expect((await run(95)).target).toEqual({ reachable: false, best: 90 });
        expect((await run(70, [{ assignment_id: "5", score: 35 }, { assignment_id: "7", score: 25 }])).target).toBeNull();
    });

    it("recalculates the dropped lab when a what-if mark passes the previous lowest score", async () => {
        const labs = {
            id: 1, name: "Labs", group_weight: 100, rules: { drop_lowest: 1 },
            assignments: [
                { id: 3, name: "First", points_possible: 50, submission: { score: 32 } },
                { id: 4, name: "Second", points_possible: 50, submission: { score: 28 } },
                { id: 5, name: "Third", points_possible: 50 },
            ],
        };
        const book = { ...course, enrollments: [{ type: "student", computed_current_score: 64 }] };
        expect(await estimate(book, [labs])).toMatchObject({
            current_percent: 67,
            target: { reachable: true, points: 38 },
            estimate_restricted: null,
        });
        const protectedLab = { ...labs, rules: { drop_lowest: 1, never_drop: [4] } };
        const protectedBook = { ...course, enrollments: [{ type: "student", computed_current_score: 60 }] };
        expect(await estimate(protectedBook, [protectedLab])).toMatchObject({
            current_percent: 63,
            target: { reachable: true, points: 42 },
        });
    });

    it("uses points when weights are off and does not invent hidden or irreproducible totals", async () => {
        const result = await estimate({ ...course, apply_assignment_group_weights: false });
        expect(result.current_percent).toBeCloseTo(100 * 65 / 90);
        expect(result.target.points).toBe(33);
        expect(await estimate({ ...course, hide_final_grades: true })).toMatchObject({
            course: { score: null }, current_percent: null, target: null, estimate_restricted: "hidden",
        });
        expect((await estimate({ ...course, has_grading_periods: true })).estimate_restricted).toBe("periods");
        expect((await estimate(course, groups.map(g => ({ ...g, rules: { drop_lowest: 1 } })))).estimate_restricted).toBe("drops");
        expect((await estimate({ ...course, enrollments: [{ type: "student", computed_current_score: 78 }] })).estimate_restricted).toBe("mismatch");
    });

    it("canvas_get_my_grades calls collectPaginated with optional course_id + state filters", async () => {
        const collect = vi.fn().mockResolvedValue([
            { id: 10, course_id: 42, grades: { current_grade: "A", final_grade: "A" } },
        ]);
        const tool = findTool("canvas_get_my_grades");
        const result = await tool.handler(
            { course_id: 42, state: ["active"] },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/users/self/enrollments",
            expect.objectContaining({ course_id: 42, state: ["active"], per_page: 100 }),
        );
        expect(result.content[0].text).toContain("current_grade");
    });

    it("canvas_get_my_grades applies client-side limit", async () => {
        const collect = vi.fn().mockResolvedValue([
            { id: 1, course_id: 1, grades: { final_score: 1 } },
            { id: 2, course_id: 2, grades: { final_score: 2 } },
            { id: 3, course_id: 3, grades: { final_score: 3 } },
        ]);
        const tool = findTool("canvas_get_my_grades");
        const result = await tool.handler(
            { limit: 2 },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        const parsed = JSON.parse(result.content[0].text) as unknown[];
        expect(parsed).toHaveLength(2);
    });

    it("canvas_get_assignment_feedback hits the submission/self endpoint", async () => {
        const get = vi.fn().mockResolvedValue({
            id: 77,
            assignment_id: 5,
            grade: "B+",
            submission_comments: [{ comment: "Good work" }],
        });
        const tool = findTool("canvas_get_assignment_feedback");
        const result = await tool.handler(
            { course_id: 42, assignment_id: 5 },
            { canvas: fakeCanvas({ get }) },
        );
        expect(get).toHaveBeenCalledWith(
            "/api/v1/courses/42/assignments/5/submissions/self",
            expect.any(Object),
        );
        expect(result.content[0].text).toContain("Good work");
    });

    it("canvas_get_grading_standards calls collectPaginated for course grading standards", async () => {
        const collect = vi.fn().mockResolvedValue([
            { id: 3, title: "Letter Grade", grading_scheme: [{ name: "A", value: 0.94 }] },
        ]);
        const tool = findTool("canvas_get_grading_standards");
        const result = await tool.handler(
            { course_id: 42 },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/courses/42/grading_standards",
            expect.any(Object),
        );
        expect(result.content[0].text).toContain("Letter Grade");
    });

    it("canvas_get_all_students_status passes workflow_state and include filters", async () => {
        const collect = vi.fn().mockResolvedValue([
            { id: 1, user_id: 10, workflow_state: "graded", assignment_id: 5 },
        ]);
        const tool = findTool("canvas_get_all_students_status");
        const result = await tool.handler(
            { course_id: 42, workflow_state: "graded", include: ["submission_comments"] },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/courses/42/students/submissions",
            expect.objectContaining({
                per_page: 100,
                student_ids: ["all"],
                workflow_state: "graded",
                include: ["submission_comments"],
            }),
        );
        expect(result.content[0].text).toContain("workflow_state");
    });

    it("canvas_get_all_students_status works without optional filters", async () => {
        const collect = vi.fn().mockResolvedValue([]);
        const tool = findTool("canvas_get_all_students_status");
        await tool.handler(
            { course_id: 42 },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledWith(
            "/api/v1/courses/42/students/submissions",
            expect.objectContaining({ per_page: 100, student_ids: ["all"] }),
        );
    });

    it("canvas_get_comprehensive_status fetches enrollments and submissions in parallel", async () => {
        const enrollments = [{ id: 1, user_id: 10, grades: { current_score: 88 } }];
        const submissions = [{ id: 2, assignment_id: 5, user_id: 10, workflow_state: "graded" }];
        const collect = vi
            .fn()
            .mockResolvedValueOnce(enrollments)
            .mockResolvedValueOnce(submissions);
        const tool = findTool("canvas_get_comprehensive_status");
        const result = await tool.handler(
            { course_id: 42 },
            { canvas: fakeCanvas({ collectPaginated: collect }) },
        );
        expect(collect).toHaveBeenCalledTimes(2);
        const parsed = JSON.parse(result.content[0].text) as { enrollments: unknown[]; submissions: unknown[] };
        expect(parsed.enrollments).toHaveLength(1);
        expect(parsed.submissions).toHaveLength(1);
    });
});
