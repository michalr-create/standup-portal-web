import Link from "next/link";
import UpcomingDatesList from "@/app/components/UpcomingDatesList";
import { trasyHref } from "@/lib/events";
import { profileTourLabel } from "@/lib/standuper-profile";
import { profileUpcomingDates, type UpcomingDate } from "@/lib/upcoming-dates";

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
    </div>
  );
}
