"use client";

import { useSyncExternalStore } from "react";
import { LANG_KEY, translate, type Lang } from "./lang";

/**
 * The console's language (16 Dec 2026). The truth is <html lang>, which
 * LANG_BOOT sets before paint; the switch changes it and tells every screen.
 * The server always draws English, so the first client pass matches it and
 * Arabic follows straight after hydration.
 */
const EVENT = "nexus-lang";
const read = (): Lang => (document.documentElement.getAttribute("lang") === "ar" ? "ar" : "en");
const subscribe = (cb: () => void) => {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
};

export function useLang(): Lang {
  return useSyncExternalStore(subscribe, read, () => "en");
}

export function useTr(): (text: string) => string {
  const lang = useLang();
  return (text: string) => translate(text, lang);
}

export function setLang(lang: Lang): void {
  const html = document.documentElement;
  html.setAttribute("lang", lang);
  if (lang === "ar") html.setAttribute("dir", "rtl");
  else html.removeAttribute("dir");
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // Blocked storage: the choice lasts this visit only.
  }
  window.dispatchEvent(new Event(EVENT));
}
