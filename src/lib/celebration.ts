import type { Options as ConfettiOptions } from "canvas-confetti";

export type CelebrationType =
  | "default"
  | "assignment"
  | "pomodoro"
  | "quiz_perfect"
  | "quiz_good"
  | "streak"
  | "streak_milestone";

export interface CelebrationOrigin {
  x: number;
  y: number;
}

export function getCelebrationOrigin(source: HTMLElement): CelebrationOrigin {
  const bounds = source.getBoundingClientRect();
  return {
    x: Math.min(
      1,
      Math.max(0, (bounds.left + bounds.width / 2) / window.innerWidth),
    ),
    y: Math.min(
      1,
      Math.max(0, (bounds.top + bounds.height / 2) / window.innerHeight),
    ),
  };
}

export async function triggerCelebration(
  type: CelebrationType = "default",
  origin?: CelebrationOrigin,
): Promise<void> {
  if (typeof window === "undefined") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;

  try {
    const { default: confetti } = await import("canvas-confetti");
    // canvas-confetti reuses the first active canvas, including its z-index
    const fire = (options: ConfettiOptions) =>
      confetti({ zIndex: 20_000, ...options });

    if (type === "quiz_perfect") {
      fire({
        particleCount: 120,
        spread: 78,
        origin: { y: 0.55 },
      });
      fire({
        particleCount: 90,
        angle: 60,
        spread: 70,
        origin: { x: 0, y: 0.7 },
      });
      fire({
        particleCount: 90,
        angle: 120,
        spread: 70,
        origin: { x: 1, y: 0.7 },
      });
      return;
    }

    if (type === "pomodoro") {
      fire({
        particleCount: 80,
        spread: 65,
        origin: { y: 0.65 },
      });
      return;
    }

    if (type === "quiz_good") {
      fire({
        particleCount: 60,
        spread: 55,
        origin: { y: 0.6 },
      });
      return;
    }

    if (type === "streak") {
      fire({
        particleCount: 50,
        spread: 50,
        origin: { y: 0.5 },
        colors: ["#f59e0b", "#fbbf24", "#fcd34d", "#fde68a"],
      });
      return;
    }

    if (type === "streak_milestone") {
      fire({
        particleCount: 150,
        spread: 90,
        origin: { y: 0.5 },
        colors: ["#f59e0b", "#fbbf24", "#f97316", "#ef4444"],
      });
      await new Promise((r) => setTimeout(r, 200));
      fire({
        particleCount: 80,
        angle: 60,
        spread: 70,
        origin: { x: 0, y: 0.6 },
        colors: ["#f59e0b", "#fbbf24"],
      });
      fire({
        particleCount: 80,
        angle: 120,
        spread: 70,
        origin: { x: 1, y: 0.6 },
        colors: ["#f59e0b", "#fbbf24"],
      });
      return;
    }

    if (type === "assignment") {
      fire({
        particleCount: 42,
        spread: 50,
        startVelocity: 28,
        scalar: 1,
        ticks: 110,
        gravity: 0.8,
        colors: ["#818cf8", "#5eead4", "#fbbf24"],
        origin: origin ?? { y: 0.6 },
      });
      return;
    }

    fire({
      particleCount: 80,
      spread: 60,
      origin: { y: 0.55 },
    });
  } catch {
    // no-op: celebration should never break user flow
  }
}
