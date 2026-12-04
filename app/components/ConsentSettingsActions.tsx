"use client";

export const consentFocusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--coral)]";

export const consentChoiceButton =
  `inline-flex min-h-11 flex-1 items-center justify-center rounded-full px-4 text-center text-sm font-black ${consentFocusRing}`;

export const consentChoiceStyle = {
  color: "var(--paper)",
  background: "transparent",
  border: "1px solid var(--line-2)",
} as const;

export default function ConsentSettingsActions({
  showWatchLaterGrant,
  onSave,
  onGrant,
}: {
  showWatchLaterGrant: boolean;
  onSave: () => void;
  onGrant: () => void;
}) {
  return (
    <div className="mt-4 flex flex-col gap-2 sm:flex-row">
      {showWatchLaterGrant ? (
        <button type="button" className={consentChoiceButton} style={consentChoiceStyle} onClick={onGrant}>
          Włącz i dodaj do listy
        </button>
      ) : null}
      <button type="button" className={consentChoiceButton} style={consentChoiceStyle} onClick={onSave}>
        Zapisz wybór
      </button>
    </div>
  );
}
