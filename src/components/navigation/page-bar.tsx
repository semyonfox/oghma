import type { ReactNode } from "react";

/** the desktop bar at the top of every main page. phones use MobileAppHeader */
export default function PageBar({
  title,
  detail,
  actions,
}: {
  title: ReactNode;
  detail?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="glass-panel @container sticky top-0 z-30 hidden h-14 shrink-0 items-center gap-3 border-b border-border-subtle px-5 lg:flex">
      <div className="flex min-w-0 flex-1 items-baseline gap-3">
        <h1 className="shrink-0 font-serif text-xl font-bold tracking-tight text-text">{title}</h1>
        {detail && <div className="min-w-0 truncate text-sm text-text-secondary">{detail}</div>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}
