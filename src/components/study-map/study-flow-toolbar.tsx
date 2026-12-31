import { Popover, PopoverPanel } from "@/components/navigation/swipe-popups";
import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { PopoverButton } from "@headlessui/react";
import {
  AdjustmentsHorizontalIcon,
  ArrowsPointingOutIcon,
  MagnifyingGlassIcon,
  MinusIcon,
  PlusIcon,
  Squares2X2Icon,
} from "@heroicons/react/24/outline";
import useMediaQuery from "@/lib/hooks/use-media-query";
import { InStudyBar } from "./study-bar";
import { islandButton, islandClass } from "./study-chrome";
import StudyDrawer from "./study-drawer";
import { MenuEntry } from "./study-module-menu";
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
          placeholder="Search this map"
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
        Show
        {filtered && (
          <>
            <span className="sr-only">(filtered)</span>
            <span className="h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
          </>
        )}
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

/** the board's part of the bar: everything on a wide one, search and the menu on a narrow one */
export function FlowBar({
  search,
  filters,
  filtered,
  saveStatus,
  menu,
  onTidy,
}: {
  search: FlowSearchProps;
  filters: FlowFilterProps;
  filtered: boolean;
  saveStatus: ReactNode;
  menu?: (boardEntries: ReactNode) => ReactNode;
  onTidy: () => void;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const compact = useMediaQuery("(max-width: 1279.98px)");
  return (
    <>
      <InStudyBar slot="status">{saveStatus}</InStudyBar>
      <InStudyBar slot="tools">
        <FlowSearch {...search} />
        <FlowFilterMenu {...filters} filtered={filtered} />
        <button
          type="button"
          className={`${islandButton} max-xl:hidden`}
          onClick={onTidy}
          title="Put moved cards back in their topic clusters"
        >
          Tidy layout
        </button>
      </InStudyBar>
      <InStudyBar slot="menu">
        {menu?.(
          compact && (
            <>
              <MenuEntry
                label="Choose what to show"
                icon={AdjustmentsHorizontalIcon}
                detail={filtered ? "Filtered" : undefined}
                onClick={() => setFiltersOpen(true)}
              />
              <MenuEntry label="Tidy layout" icon={Squares2X2Icon} onClick={onTidy} />
            </>
          ),
        )}
        {filtered && (
          <span
            className="pointer-events-none absolute right-2 top-2.5 h-2 w-2 rounded-full bg-accent xl:hidden"
            aria-hidden="true"
          />
        )}
      </InStudyBar>
      <StudyDrawer
        open={filtersOpen}
        title="Choose what to show"
        docked={false}
        onClose={() => setFiltersOpen(false)}
      >
        <FlowFilterFields {...filters} />
      </StudyDrawer>
    </>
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
