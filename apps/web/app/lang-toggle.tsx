"use client";

import { play } from "@/lib/sound";
import { setLang, useLang } from "@/lib/use-lang";

/**
 * English / العربية (16 Dec 2026, like REM's switch): beside light / dark.
 * The button names the other language, written in that language, so someone
 * who reads only one of them can always find their way back.
 */
export function LangToggle() {
  const lang = useLang();
  const next = lang === "ar" ? "en" : "ar";
  return (
    <button
      type="button"
      className="lang-toggle"
      onClick={() => {
        play("tick");
        setLang(next);
      }}
      aria-label={lang === "ar" ? "Switch to English" : "التبديل إلى العربية"}
      title={lang === "ar" ? "English" : "العربية"}
    >
      {lang === "ar" ? <span lang="en">EN</span> : <span lang="ar">ع</span>}
    </button>
  );
}
