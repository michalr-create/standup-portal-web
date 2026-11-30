import { formatEventCardDate, wystepHref } from "@/lib/events";
import { isUpcomingDateStatus, type UpcomingDate } from "@/lib/upcoming-dates";

const focusRing =
  "rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--coral)]";

/**
 * Text rows of upcoming shows. One plain anchor per row, server-rendered,
 * shared by the standuper profile and the event page.
 */
export default function UpcomingDatesList({
  label,
  ariaLabel,
  dates,
  className,
}: {
  label: string;
  ariaLabel: string;
  dates: readonly UpcomingDate[];
  className?: string;
}) {
  const rows = dates.filter(
    (date) => isUpcomingDateStatus(date.status) && Number.isSafeInteger(date.id) && date.id > 0,
  );
  if (rows.length === 0) return null;

  return (
    <nav aria-label={ariaLabel} className={className ? `w-full ${className}` : "w-full"}>
      <p className="mono m-0 text-xs uppercase" style={{ color: "var(--paper-mute)", letterSpacing: ".16em" }}>
        {label}
      </p>
      <ul className="m-0 mt-1 w-full list-none p-0">
        {rows.map((date, index) => {
          const city = date.city.trim();
          const venue = date.venue.trim();
          return (
            <li
              key={date.id}
              style={index > 0 ? { borderTop: "1px solid var(--line)" } : undefined}
            >
              <a
                href={wystepHref(date.id)}
                className={`flex min-h-11 w-full items-center gap-3 py-2 text-sm hover:text-white ${focusRing}`}
                style={{ minHeight: 44 }}
              >
                <span className="min-w-0">
                  <time dateTime={date.startsAt}>{formatEventCardDate(date.startsAt)}</time>
                  {city ? <span>{" \u00b7 "}{city}</span> : null}
                  {venue ? (
                    <span className="hidden sm:inline" style={{ color: "var(--paper-mute)" }}>
                      {" \u00b7 "}
                      {venue}
                    </span>
                  ) : null}
                  {date.status === "sold_out" ? (
                    <span style={{ color: "var(--paper-mute)" }}>{" wyprzedane"}</span>
                  ) : null}
                </span>
                <span aria-hidden="true" className="ml-auto shrink-0" style={{ color: "var(--paper-mute)" }}>
                  {"\u203a"}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
