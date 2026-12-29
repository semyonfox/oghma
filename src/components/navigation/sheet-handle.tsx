"use client";

export default function SheetHandle({
  className = "sm:hidden",
}: {
  className?: string;
}) {
  return (
    <div
      data-sheet-drag
      aria-hidden="true"
      className={`flex h-11 shrink-0 touch-none select-none items-center justify-center ${className}`}
    >
      <div className="h-1.5 w-10 rounded-full bg-border-strong" />
    </div>
  );
}
