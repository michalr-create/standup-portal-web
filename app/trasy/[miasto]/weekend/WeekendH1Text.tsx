/**
 * Visible H1 text for /trasy/{slug}/weekend.
 * The string stays the one metadata and JSON-LD already use.
 * A later-weekend date range is the only piece that must not break mid-range.
 */
export default function WeekendH1Text({
  text,
  range,
}: {
  text: string;
  range: string | null;
}) {
  if (!range) return text;
  const at = text.indexOf(range);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <span className="whitespace-nowrap">{range}</span>
      {text.slice(at + range.length)}
    </>
  );
}
