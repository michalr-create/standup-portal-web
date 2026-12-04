import {
  getConsent,
  hasConsent,
  openConsentSettings,
  saveConsent,
  type ConsentChoice,
} from "./consent.ts";
import type { LibraryLists } from "./library-sync.ts";

/**
 * One signed-out "Do obejrzenia" click waiting for the functional category.
 * The banner settles it when the visitor saves a choice, and drops it on close.
 * A later consent write that did not come from that prompt must not replay it.
 */
let pendingItemId: number | null = null;
let settle: "choice" | null = null;

export function watchLaterNeedsConsent(signedIn: boolean): boolean {
  return !signedIn && !hasConsent("functional");
}

/** Remember the video and open the cookie prompt. A newer click replaces the previous one. */
export function requestWatchLaterConsent(itemId: number): void {
  if (!Number.isSafeInteger(itemId) || itemId <= 0) return;
  pendingItemId = itemId;
  settle = null;
  openConsentSettings({ watchLater: true });
}

/**
 * The settings panel shows "Włącz i dodaj do listy" only for the open that
 * this click just dispatched, and only while that video is still pending.
 * A later open from the footer, a heart, or "Ustawienia" does not qualify.
 */
export function watchLaterGrantVisible(detail: unknown): boolean {
  if (!detail || typeof detail !== "object") return false;
  return (detail as { watchLater?: unknown }).watchLater === true && pendingItemId != null;
}

/**
 * Grant the functional category and leave every other category as stored
 * (off when the visitor has no current choice). Does not read the panel switches.
 */
export function saveFunctionalForWatchLater(now = Date.now()): ConsentChoice {
  const stored = getConsent(now);
  return saveConsent(
    {
      functional: true,
      analytics: stored?.analytics === true,
      embeds: stored?.embeds === true,
    },
    now,
  );
}

export function cancelWatchLaterConsent(): void {
  pendingItemId = null;
  settle = null;
}

/**
 * Call immediately before the banner writes a choice (accept, reject, or save).
 * The consent event then grants the video only when functional consent is on.
 */
export function commitConsentChoice(save: () => void): void {
  if (pendingItemId != null) settle = "choice";
  save();
}

/**
 * Incidental consent writes (for example YouTube embed memory) close the prompt
 * without being the visitor's answer to this click. Drop the pending video.
 * A choice committed above sets `settle` first, so this no-ops for that write.
 */
export function noteExternalConsentChange(): void {
  if (settle === "choice") return;
  pendingItemId = null;
}

/**
 * Read once from the consent listener. Returns the video id only when this
 * prompt saved functional consent. Any other outcome clears the pending click.
 */
export function takeGrantedWatchLaterId(): number | null {
  if (settle !== "choice") return null;
  const itemId = pendingItemId;
  pendingItemId = null;
  settle = null;
  if (itemId == null || !hasConsent("functional")) return null;
  return itemId;
}

/** Same newest-first insert the watch-later toggle uses when turning a video on. */
export function applyWatchLaterConsent(lists: LibraryLists, itemId: number | null): LibraryLists {
  if (itemId == null) return lists;
  return { ...lists, later: [itemId, ...lists.later.filter((id) => id !== itemId)] };
}
