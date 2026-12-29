export default function SheetHandle({ className = "sm:hidden" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-border-strong ${className}`}
    />
  );
}
