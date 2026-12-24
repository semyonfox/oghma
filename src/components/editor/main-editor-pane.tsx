"use client";

import { FC, useEffect } from "react";
import useMediaQuery from "@/lib/hooks/use-media-query";
import useLayoutStore from "@/lib/notes/state/layout";
import useI18n from "@/lib/notes/hooks/use-i18n";
import EditorPane from "./editor-pane";

const MainEditorPane: FC<{ primaryLoading?: boolean }> = ({ primaryLoading = false }) => {
  const { t } = useI18n();
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const paneA = useLayoutStore((s) => s.paneA);
  const setActivePane = useLayoutStore((s) => s.setActivePane);

  useEffect(() => {
    if (isDesktop === false) setActivePane("A");
  }, [isDesktop, setActivePane]);

  return (
    <div className="relative h-full w-full" data-pane-shortcut="true">
      <div className={primaryLoading ? "invisible h-full" : "h-full"} inert={primaryLoading}>
        <EditorPane pane="A" file={paneA} splitInteractionsEnabled={isDesktop === true} />
      </div>
      {primaryLoading && (
        <div role="status" className="absolute inset-0 px-6 py-8 sm:px-10">
          <span className="sr-only">{t("Loading...")}</span>
          <div aria-hidden="true" className="mx-auto max-w-prose space-y-3">
            <div className="skeleton mb-7 h-5 w-2/5 rounded-radius-sm" />
            <div className="skeleton h-3 w-full rounded-radius-sm" />
            <div className="skeleton h-3 w-11/12 rounded-radius-sm" />
            <div className="skeleton h-3 w-4/5 rounded-radius-sm" />
          </div>
        </div>
      )}
    </div>
  );
};

export default MainEditorPane;
