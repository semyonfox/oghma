"use client";

import { useEffect } from "react";
import PrimaryNavigation from "@/components/navigation/primary-navigation";
import MobileBottomNavigation from "@/components/navigation/mobile-bottom-navigation";
import StudyWorkspace from "@/components/study-map/study-workspace";
import { StudyBarFrame } from "@/components/study-map/study-bar";
import { ChromeFrame, StudyMapSkeleton } from "@/components/study-map/study-chrome";
import useLayoutStore from "@/lib/notes/state/layout";
import type { StudyMapSummary } from "@/lib/study-map/types";

export default function StudyMapPageClient(props: {
  initialMaps: StudyMapSummary[] | null;
  initialMapId: string | null;
  initialNoteId: string | null;
}) {
  const { initialMaps, initialMapId, initialNoteId } = props;
  const setActiveNav = useLayoutStore((state) => state.setActiveNav);
  useEffect(() => {
    setActiveNav("study-map");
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
            <StudyBarFrame>
              <ChromeFrame>
                <StudyMapSkeleton />
              </ChromeFrame>
            </StudyBarFrame>
          )}
        </div>
      </div>
      <MobileBottomNavigation />
    </div>
  );
}
