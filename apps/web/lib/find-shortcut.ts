"use client";

import { useEffect, type RefObject } from "react";

/**
 * Ctrl+F finds a listing (19 Dec 2026). The owner: staff "can search the
 * listing there ... use ctrl_f". On a page with its own search box, Ctrl+F
 * (Cmd+F on a Mac) puts the cursor in that box with its words selected, since
 * the browser's Find only sees the cards on screen. Pressed again while in the
 * box, it is the browser's own Find. "/" does the same when not typing.
 */

type Key = { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean };

/** Whether this key press should go to the page's search box. Pure. */
export function takesFind(e: Key, where: { inBox: boolean; typing: boolean }): boolean {
  if (e.altKey || e.shiftKey) return false;
  if (e.key.toLowerCase() === "f" && (e.ctrlKey || e.metaKey)) return !where.inBox;
  if (e.key === "/" && !e.ctrlKey && !e.metaKey) return !where.typing && !where.inBox;
  return false;
}

const typingIn = (el: Element | null) =>
  !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el as HTMLElement).isContentEditable);

/** Sends Ctrl+F (and "/") on this page to `box`, while the box is on screen. */
export function useFindShortcut(box: RefObject<HTMLInputElement | null>): void {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // One box per key press: the first one on screen to claim it keeps it.
      if (e.defaultPrevented) return;
      const input = box.current;
      if (!input || input.offsetParent === null) return;
      input.dataset.findBox = "";
      // In any page search box already, Ctrl+F is the browser's own Find.
      const active = document.activeElement;
      const inBox = active instanceof HTMLElement && active.dataset.findBox !== undefined;
      if (!takesFind(e, { inBox, typing: typingIn(active) })) return;
      e.preventDefault();
      input.focus();
      input.select();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [box]);
}
