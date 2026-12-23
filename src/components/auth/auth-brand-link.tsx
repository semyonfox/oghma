"use client";

import Link from "next/link";
import BrandLogo from "@/components/brand-logo";
import useI18n from "@/lib/notes/hooks/use-i18n";

export default function AuthBrandLink({ inNativeApp }: { inNativeApp: boolean }) {
  const { t } = useI18n();

  return (
    <Link
      href={inNativeApp ? "/login" : "/"}
      className="inline-flex items-center gap-2.5"
      aria-label={t("OghmaNotes")}
    >
      <BrandLogo size={30} priority />
      <span className="font-serif text-lg font-semibold text-text">
        {t("OghmaNotes")}
      </span>
    </Link>
  );
}
