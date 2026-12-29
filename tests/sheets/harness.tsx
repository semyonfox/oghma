import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Dialog,
  DialogTitle,
  MenuButton,
  MenuItem,
  PopoverButton,
  Listbox,
  ListboxButton,
  ListboxOption,
} from "@headlessui/react";
import { Locale } from "@/locales";
import I18nProvider from "@/lib/i18n/provider";
import MobileSheet from "@/components/navigation/mobile-sheet";
import MobileDrawer from "@/components/navigation/mobile-drawer";
import CalendarDialog from "@/components/calendar/calendar-dialog";
import StudyDrawer from "@/components/study-map/study-drawer";
import SheetPanel from "@/components/navigation/sheet-panel";
import SheetHandle from "@/components/navigation/sheet-handle";
import {
  Menu,
  MenuItems,
  Popover,
  PopoverPanel,
  ListboxOptions,
} from "@/components/navigation/swipe-popups";
import "@/app/globals.css";

function Content() {
  return (
    <>
      <label className="block p-3">
        Revision note
        <input
          className="block min-h-11 w-full border p-2"
          defaultValue="Clouds form when air cools."
        />
      </label>
      <label className="block p-3">
        Study time
        <input aria-label="Study time" type="range" defaultValue={30} />
      </label>
      <div data-swipe-ignore className="m-3 h-24 bg-subtle p-3" tabIndex={0}>
        Study map
      </div>
      {Array.from({ length: 20 }, (_, index) => (
        <p className="p-3" key={index}>
          Made-up revision point {index + 1}
        </p>
      ))}
    </>
  );
}

function Harness() {
  const [open, setOpen] = useState<string | null>(null);
  const [course, setCourse] = useState("All courses");
  const [draft, setDraft] = useState("");
  const close = () => setOpen(null);
  return (
    <I18nProvider locale={Locale.EN} lngDict={{}}>
      <main data-current-sheet={open ?? ""} className="min-h-dvh bg-background p-5 text-text">
        <h1 className="font-serif text-2xl">OghmaNotes</h1>
        <p className="my-3 text-text-secondary">
          Weather revision, a made-up note
        </p>
        <div className="grid grid-cols-2 gap-3">
          {[
            "Note options",
            "Calendar",
            "Drawer",
            "Study panel",
            "Unsaved form",
            "Required answer",
          ].map((name) => (
            <button
              className="min-h-11 rounded-lg border p-2"
              key={name}
              onClick={() => {
                setDraft("");
                setOpen(name);
              }}
            >
              {name}
            </button>
          ))}
          <Menu>
            <MenuButton className="min-h-11 border p-2">Action menu</MenuButton>
            <MenuItems
              anchor="bottom start"
              className="z-[80] w-60 rounded-lg border bg-surface-overlay p-2 text-text shadow-float"
            >
              <MenuItem>
                <button className="min-h-11 w-full">Pin note</button>
              </MenuItem>
              <MenuItem>
                <button className="min-h-11 w-full">Copy note</button>
              </MenuItem>
            </MenuItems>
          </Menu>
          <Popover>
            <PopoverButton className="min-h-11 border p-2">
              Course picker
            </PopoverButton>
            <PopoverPanel
              anchor="bottom end"
              className="z-[80] w-60 rounded-lg border bg-surface-overlay p-2 text-text shadow-float"
            >
              <button className="min-h-11 w-full">Weather studies</button>
              <button className="min-h-11 w-full">All notes</button>
            </PopoverPanel>
          </Popover>
          <Listbox value={course} onChange={setCourse}>
            <div className="relative">
              <ListboxButton className="min-h-11 border p-2">
                {course}
              </ListboxButton>
              <ListboxOptions className="absolute z-[80] w-60 rounded-lg border bg-surface-overlay p-2 text-text shadow-float">
                <ListboxOption value="All courses" className="min-h-11 p-2">
                  All courses
                </ListboxOption>
                <ListboxOption value="Weather studies" className="min-h-11 p-2">
                  Weather studies
                </ListboxOption>
              </ListboxOptions>
            </div>
          </Listbox>
        </div>
        <MobileSheet
          open={open === "Note options"}
          onClose={close}
          title="Note options"
        >
          <Content />
        </MobileSheet>
        <CalendarDialog
          open={open === "Calendar"}
          onClose={close}
          title="Calendar"
        >
          <div className="overflow-y-auto">
            <Content />
          </div>
        </CalendarDialog>
        <MobileDrawer open={open === "Drawer"} onClose={close} title="Drawer">
          <div className="h-full overflow-y-auto">
            <Content />
          </div>
        </MobileDrawer>
        <StudyDrawer
          open={open === "Study panel"}
          docked={false}
          onClose={close}
          title="Study panel"
        >
          <Content />
        </StudyDrawer>
        <CalendarDialog
          open={open === "Unsaved form"}
          onClose={close}
          dirty={draft.length > 0}
          title="Unsaved form"
        >
          <label className="p-4">
            Draft
            <textarea
              className="block w-full border p-2"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
        </CalendarDialog>
        <Dialog
          open={open === "Required answer"}
          onClose={() => {}}
          role="alertdialog"
          className="relative z-[90]"
        >
          <div className="fixed inset-0 flex items-end bg-black/40">
            <SheetPanel
              open={open === "Required answer"}
              onClose={close}
              className="w-full rounded-t-xl bg-surface-overlay p-4 text-text"
            >
              <SheetHandle />
              <DialogTitle
                data-sheet-drag
                className="min-h-11 touch-none select-none"
              >
                Required answer
              </DialogTitle>
              <p>Keep this made-up revision plan?</p>
              <button className="min-h-11 p-3" onClick={close}>
                Keep plan
              </button>
            </SheetPanel>
          </div>
        </Dialog>
        <button
          className="mt-5 min-h-11 border p-2"
          onClick={() => {
            document.documentElement.classList.toggle("dark");
            document.documentElement.classList.toggle("light");
          }}
        >
          Switch theme
        </button>
        <div
          data-drag-end
          className="fixed bottom-2 left-2 h-2 w-2"
          aria-hidden="true"
        />
      </main>
    </I18nProvider>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing test root");
createRoot(root).render(<Harness />);
