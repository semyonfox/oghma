"use client";

import { useEffect } from "react";
import dynamic from "next/dynamic";
import PrimaryNavigation from "@/components/navigation/primary-navigation";
import MobileBottomNavigation from "@/components/navigation/mobile-bottom-navigation";
import { StudyBarFrame } from "@/components/study-map/study-bar";
import { ChromeFrame, StudyMapSkeleton } from "@/components/study-map/study-chrome";
import useLayoutStore from "@/lib/notes/state/layout";
import type { StudyMapSummary } from "@/lib/study-map/types";

// loading.tsx draws this page too, and links to the study map prefetch what it imports.
// the board loads when the page opens, not on every page with a link here
const loadWorkspace = () => import("@/components/study-map/study-workspace");
const StudyWorkspace = dynamic(loadWorkspace, { loading: WorkspaceSkeleton });

function WorkspaceSkeleton() {
  return (
    <StudyBarFrame>
      <ChromeFrame>
        <StudyMapSkeleton />
      </ChromeFrame>
    </StudyBarFrame>
  );
}

export default function StudyMapPageClient(props: {
  initialMaps: StudyMapSummary[] | null;
  initialMapId: string | null;
  initialNoteId: string | null;
}) {
  const { initialMaps, initialMapId, initialNoteId } = props;
  const setActiveNav = useLayoutStore((state) => state.setActiveNav);
  useEffect(() => {
    setActiveNav("study-map");
    void loadWorkspace().catch(() => {});
  }, [setActiveNav]);
  return (
    <div className="flex h-app flex-col bg-app-page text-text">
      <div className="flex min-h-0 flex-1">
        <div className="desktop-navigation-rail hidden w-64 shrink-0 border-r border-border lg:block">
          <PrimaryNavigation variant="sidebar" />
        </div>
        {/* the canvas fills this column and stops above the mobile dock */}
        <div className="mobile-dock-clearance flex min-w-0 flex-1 flex-col overflow-hidden">
          {initialMaps ? (
            <StudyWorkspace initialMaps={initialMaps} initialMapId={initialMapId} initialNoteId={initialNoteId} />
          ) : (
            <WorkspaceSkeleton />
          )}
        </div>
      </div>
      <MobileBottomNavigation />
    </div>
  );
}
