import Link from "next/link";
import UpcomingDatesList from "@/app/components/UpcomingDatesList";
import { trasyHref } from "@/lib/events";
import { profileCityLinks } from "@/lib/profile-cities";
import { profileTourLabel } from "@/lib/standuper-profile";
import { profileUpcomingDates, type UpcomingDate } from "@/lib/upcoming-dates";

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--coral)]";
const cityLinkClass = `inline-block py-1 underline decoration-[var(--line-2)] underline-offset-4 hover:text-white ${focusRing}`;

export default function ProfileTour({
  slug,
  name,
  count,
  dates,
}: {
  slug: string;
  name: string;
  count: number;
  dates: readonly UpcomingDate[];
}) {
  const label = profileTourLabel(count);
  if (!label) return null;
  const upcoming = profileUpcomingDates(dates, count);
  const cities = profileCityLinks(dates);
  const personName = name.trim();

  return (
    <div className="mt-6">
      <Link
        href={trasyHref({ osoba: slug })}
        className="inline-flex min-h-12 w-full items-center justify-center rounded-full px-6 py-3 text-base font-black transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--coral)] sm:w-auto"
        style={{ background: "var(--coral)", color: "var(--ink)" }}
      >
        {label}
      </Link>
      {upcoming.length > 0 ? (
        <UpcomingDatesList
          className="mt-4"
          label="Najbliższe terminy"
          ariaLabel={personName ? `Najbliższe terminy ${personName}` : "Najbliższe terminy"}
          dates={upcoming}
        />
      ) : null}
      {cities.length > 0 ? (
        <p className="mt-3 text-sm" style={{ color: "var(--paper-dim)" }}>
          {"Gra w miastach: "}
          {cities.map((city, index) => (
            <span key={city.href}>
              {index > 0 ? <span aria-hidden="true">{" · "}</span> : null}
              <a href={city.href} className={cityLinkClass}>
                {city.name}
              </a>
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}
