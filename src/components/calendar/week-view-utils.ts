import { formatDateKey } from "@/lib/notes/utils/calendar-date";

export const WEEK_START_HOUR = 6;
export const WEEK_END_HOUR = 24;
const MIN_BLOCK_HEIGHT = 14;

// wall-clock hours, so DST days still line up with the hour labels
function hourOfDay(date: Date): number {
  return date.getHours() + date.getMinutes() / 60;
}

function clampHour(hour: number): number {
  return Math.min(WEEK_END_HOUR, Math.max(WEEK_START_HOUR, hour));
}

/**
 * Pixel offset of a point in time on the week grid. Times before the first
 * visible hour (Canvas often uses 00:00 deadlines) pin to the top instead of
 * rendering above the grid.
 */
export function weekGridOffset(date: Date, hourHeight: number): number {
  return (clampHour(hourOfDay(date)) - WEEK_START_HOUR) * hourHeight;
}

/**
 * Position of a block in its start day's column. A block that runs past
 * midnight is cut at the end of that day.
 */
export function weekGridBlockPosition(
  start: Date,
  end: Date,
  hourHeight: number,
): { top: number; height: number } {
  const startHour = clampHour(hourOfDay(start));
  const endHour =
    formatDateKey(end) === formatDateKey(start)
      ? clampHour(hourOfDay(end))
      : WEEK_END_HOUR;
  return {
    top: (startHour - WEEK_START_HOUR) * hourHeight,
    height: Math.max((endHour - startHour) * hourHeight, MIN_BLOCK_HEIGHT),
  };
}

// click and drop use the same nearest half-hour slot
export function weekGridSlot(dateKey: string, y: number, hourHeight: number): Date {
  const date = new Date(`${dateKey}T00:00:00`);
  const minutes =
    WEEK_START_HOUR * 60 + Math.round((Math.max(0, y) / hourHeight) * 2) * 30;
  date.setMinutes(Math.min(WEEK_END_HOUR * 60, minutes));
  return date;
}

/**
 * Side-by-side lanes for blocks that overlap on screen. Overlapping blocks
 * share a cluster, and every block in a cluster gets the cluster's lane count
 * so their widths line up.
 */
export function overlapLanes(
  spans: readonly { top: number; height: number }[],
): { lane: number; lanes: number }[] {
  const result = spans.map(() => ({ lane: 0, lanes: 1 }));
  const order = spans.map((_, index) => index).sort((a, b) => spans[a].top - spans[b].top);

  let cluster: number[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -Infinity;
  const closeCluster = () => {
    for (const index of cluster) result[index].lanes = laneEnds.length;
    cluster = [];
    laneEnds = [];
  };

  for (const index of order) {
    const { top, height } = spans[index];
    if (top >= clusterEnd) closeCluster();
    let lane = laneEnds.findIndex((end) => end <= top);
    if (lane === -1) lane = laneEnds.push(0) - 1;
    laneEnds[lane] = top + height;
    result[index].lane = lane;
    cluster.push(index);
    clusterEnd = Math.max(clusterEnd, top + height);
  }
  closeCluster();
  return result;
}
