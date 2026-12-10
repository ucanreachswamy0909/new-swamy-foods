import {
  DEFAULT_LOCALE,
  normalizeLocale,
  type Locale,
} from "./config";
import { en } from "./en";
import { hi } from "./hi";
import { te } from "./te";
import type { TranslationDictionary } from "./types";

export * from "./config";
export * from "./types";

const DICTIONARIES: Record<Locale, TranslationDictionary> = {
  en,
  te,
  hi,
};

export function getDictionary(locale: Locale | string | null | undefined): TranslationDictionary {
  const normalized = normalizeLocale(locale);
  return DICTIONARIES[normalized] || DICTIONARIES[DEFAULT_LOCALE];
}
