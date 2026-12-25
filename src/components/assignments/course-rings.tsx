import type { Assignment } from "@/lib/notes/state/assignments";

interface CourseRingData {
  name: string;
  color: string;
  done: number;
  total: number;
}

function toCourseRings(assignments: Assignment[]): CourseRingData[] {
  const rings = new Map<string, CourseRingData>();
  for (const assignment of assignments) {
    const name = assignment.course_name ?? "Other";
    const ring = rings.get(name) ?? {
      name,
      color: assignment.course_color ?? "var(--color-accent)",
      done: 0,
      total: 0,
    };
    ring.total += 1;
    if (assignment.status === "done") ring.done += 1;
    rings.set(name, ring);
  }
  return Array.from(rings.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export default function CourseRings({ assignments }: { assignments: Assignment[] }) {
  const courses = toCourseRings(assignments);
  if (courses.length === 0) return null;

  const size = 120;
  const center = size / 2;
  const strokeWidth = 6;
  const gap = 3;
  const outerRadius = center - strokeWidth / 2 - 1;

  return (
    <div className="hidden flex-col items-center gap-2 px-3 py-3 sm:flex">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        {courses.map((course, index) => {
          const radius = outerRadius - index * (strokeWidth + gap);
          if (radius <= 0) return null;
          const circumference = 2 * Math.PI * radius;
          const progress = course.total > 0 ? course.done / course.total : 0;

          return (
            <g key={course.name}>
              <circle
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                strokeWidth={strokeWidth}
                className="stroke-border-subtle"
              />
              {progress > 0 && (
                <circle
                  cx={center}
                  cy={center}
                  r={radius}
                  fill="none"
                  strokeWidth={strokeWidth}
                  stroke={course.color}
                  strokeDasharray={`${circumference * progress} ${circumference * (1 - progress)}`}
                  strokeLinecap="round"
                  transform={`rotate(-90 ${center} ${center})`}
                />
              )}
            </g>
          );
        })}
      </svg>

      <div className="flex max-w-full flex-col gap-1">
        {courses.map((course) => {
          const progress =
            course.total > 0 ? Math.round((course.done / course.total) * 100) : 0;
          return (
            <div
              key={course.name}
              className="flex items-center gap-1.5 text-xs leading-4 text-text-tertiary"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: course.color }}
              />
              <span className="max-w-[120px] truncate">{course.name}</span>
              <span className="ml-auto font-mono tabular-nums opacity-70">{progress}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
