import { Locale } from "@/locales";

/** plain "en" formats dates the US way, as 3/4 for 4 March, so English uses Irish order and the 24 hour clock */
export function dateLocale(locale: string) {
  return locale === Locale.EN ? "en-IE" : locale;
}
