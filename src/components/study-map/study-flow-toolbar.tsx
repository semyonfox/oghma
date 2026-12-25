import type { Dispatch, SetStateAction } from "react";
import { Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import {
  AdjustmentsHorizontalIcon,
  ArrowsPointingOutIcon,
  MagnifyingGlassIcon,
  MinusIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import { islandButton, islandClass } from "./study-chrome";
import { FILTERS, iconButton, type FilterKey } from "./study-flow-model";

interface FlowSearchProps {
  query: string;
  setQuery: (query: string) => void;
  searchOpen: boolean;
  setSearchOpen: Dispatch<SetStateAction<boolean>>;
  /** Enter jumps to the first matching topic or card */
  onSearch: () => void;
}

/** the search box, which drops below the bar when that is short of room */
export function FlowSearch({
  query,
  setQuery,
  searchOpen,
  setSearchOpen,
  onSearch,
}: FlowSearchProps) {
  return (
    <>
      <button
        type="button"
        className={`${islandButton} min-h-11 min-w-11 xl:hidden`}
        aria-label="Search the map"
        aria-expanded={searchOpen}
        onClick={() => setSearchOpen((open) => !open)}
      >
        <MagnifyingGlassIcon className="h-[22px] w-[22px]" aria-hidden="true" />
      </button>
      <label
        className={`relative items-center ${searchOpen ? "flex max-xl:absolute max-xl:right-3 max-xl:top-full max-xl:mt-2 max-xl:w-[min(calc(100%-1.5rem),24rem)] max-xl:rounded-radius-lg max-xl:border max-xl:border-border-subtle max-xl:bg-surface max-xl:p-1 max-xl:shadow-float" : "hidden xl:flex"}`}
      >
        <span className="sr-only">Search the map</span>
        <MagnifyingGlassIcon
          className="pointer-events-none absolute left-2.5 h-4 w-4 text-text-tertiary max-xl:left-3.5"
          aria-hidden="true"
        />
        <input
          type="search"
          value={query}
          autoFocus={searchOpen}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              // a first Escape clears the search, a second closes whatever is open
              if (query) event.preventDefault();
              else setSearchOpen(false);
              setQuery("");
            }
            if (event.key === "Enter") onSearch();
          }}
          placeholder="Search notes and topics"
          className="min-h-8 w-full rounded-radius-md bg-background/70 py-1 pl-8 pr-2 text-base text-text placeholder:text-text-tertiary focus-visible:outline-2 focus-visible:outline-accent md:text-sm xl:w-44 2xl:w-56"
        />
      </label>
    </>
  );
}

interface FlowFilterProps {
  hidden: Set<FilterKey>;
  setHidden: Dispatch<SetStateAction<Set<FilterKey>>>;
  showSuggested: boolean;
  setShowSuggested: (show: boolean) => void;
  showLinks: boolean;
  setShowLinks: (show: boolean) => void;
}

export function FlowFilterFields({
  hidden,
  setHidden,
  showSuggested,
  setShowSuggested,
  showLinks,
  setShowLinks,
}: FlowFilterProps) {
  return (
    <>
      <fieldset>
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-tertiary">
          Cards
        </legend>
        {FILTERS.map(([key, label]) => (
          <label
            key={key}
            className="flex min-h-8 items-center gap-2"
          >
            <input
              type="checkbox"
              checked={!hidden.has(key)}
              onChange={(event) =>
                setHidden((current) => {
                  const next = new Set(current);
                  if (event.target.checked) next.delete(key);
                  else next.add(key);
                  return next;
                })
              }
            />
            {label}
          </label>
        ))}
      </fieldset>
      <fieldset className="mt-2 border-t border-border-subtle pt-2">
        <legend className="sr-only">Relations</legend>
        <label className="flex min-h-8 items-center gap-2">
          <input
            type="checkbox"
            checked={showSuggested}
            onChange={(event) =>
              setShowSuggested(event.target.checked)
            }
          />{" "}
          Suggested topics
        </label>
        <label className="flex min-h-8 items-center gap-2">
          <input
            type="checkbox"
            checked={showLinks}
            onChange={(event) => setShowLinks(event.target.checked)}
          />{" "}
          Links between notes
        </label>
      </fieldset>
    </>
  );
}

/** which cards and relations the board shows */
export function FlowFilterMenu({ filtered, ...filters }: FlowFilterProps & { filtered: boolean }) {
  return (
    <Popover>
      <PopoverButton
        className={`${islandButton} max-xl:hidden`}
        title="Choose which cards and relations to show"
      >
        <AdjustmentsHorizontalIcon
          className="h-4 w-4"
          aria-hidden="true"
        />
        Show{filtered ? " (filtered)" : ""}
      </PopoverButton>
      <PopoverPanel
        anchor="bottom end"
        className="z-[60] w-60 rounded-radius-lg border border-border-subtle bg-surface-overlay p-3 text-sm text-text shadow-float [--anchor-gap:8px] [--anchor-padding:8px] focus:outline-none"
      >
        <FlowFilterFields {...filters} />
      </PopoverPanel>
    </Popover>
  );
}

export function FlowZoomControls({
  zoom,
  zoomBy,
  fit,
}: {
  zoom: number;
  zoomBy: (factor: number) => void;
  fit: () => void;
}) {
  return (
    <div
      data-flow-overlay
      className={`absolute bottom-3 right-3 z-30 ${islandClass}`}
    >
      <button
        type="button"
        className={iconButton}
        onClick={() => zoomBy(0.8)}
        aria-label="Zoom out"
      >
        <MinusIcon className="h-4 w-4" aria-hidden="true" />
      </button>
      <span
        className="min-w-12 text-center text-xs tabular-nums text-text-tertiary"
        aria-live="off"
      >
        {Math.round(zoom * 100)}%
      </span>
      <button
        type="button"
        className={iconButton}
        onClick={() => zoomBy(1.25)}
        aria-label="Zoom in"
      >
        <PlusIcon className="h-4 w-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        className={iconButton}
        onClick={fit}
        aria-label="Fit everything"
      >
        <ArrowsPointingOutIcon className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
