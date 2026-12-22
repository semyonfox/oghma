import { z } from "zod";
import { courseworkItem } from "@/lib/canvas-mcp/src/tools/coursework";
import { courseSummary, gradebook } from "@/lib/canvas-mcp/src/tools/gradebook";
import { assignmentFeedbackSchema } from "./assignment-feedback";

export const courseworkOverview = z.object({
  domain: z.string(),
  courses: z.array(courseSummary),
  items: z.array(courseworkItem),
  start_date: z.string(),
  end_date: z.string(),
  incomplete: z.array(z.enum(["courses", "planner", "missing"])),
});
export type CourseworkOverview = z.infer<typeof courseworkOverview>;

export const courseDetails = gradebook.extend({
  feedback: z.record(z.string(), assignmentFeedbackSchema).nullable(),
});
export type CourseDetails = z.infer<typeof courseDetails>;
