const FALLBACK_HEADING = "Open mic";

function visible(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** Case- and whitespace-insensitive label compare. Internal whitespace collapses. */
function sameLabel(left: string, right: string): boolean {
  const fold = (value: string) => value.replace(/\s+/g, " ").toLocaleLowerCase("pl");
  return fold(left) === fold(right);
}

/**
 * Heading of one "Najbliższe terminy" row. The cycle name wins; a ticket-portal
 * title that is a different label is the subtitle. With no cycle, the date title
 * is the heading and there is no subtitle.
 */
export function openMicDateHeading(
  cycleName: string | null | undefined,
  dateTitle: string | null | undefined,
): { heading: string; subtitle: string | null } {
  const cycle = visible(cycleName);
  const title = visible(dateTitle);
  if (!cycle) return { heading: title ?? FALLBACK_HEADING, subtitle: null };
  if (!title || sameLabel(cycle, title)) return { heading: cycle, subtitle: null };
  return { heading: cycle, subtitle: title };
}
