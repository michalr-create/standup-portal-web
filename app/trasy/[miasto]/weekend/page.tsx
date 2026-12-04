import type { ReactNode } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import Breadcrumbs from "@/app/components/Breadcrumbs";
import JsonLd from "@/app/components/JsonLd";
import { CITY_LANDINGS, resolveCityParam } from "@/lib/city-landings";
import { cityTourListItems } from "@/lib/city-tour-copy";
import { getCityWeekendEvents } from "@/lib/data";
import { groupEventsByMonth, terminLabel } from "@/lib/events";
import { weekendPageGraph } from "@/lib/jsonld";
import { openMicCityByName } from "@/lib/open-mic-cities";
import { formatWeekendRange, selectWeekend, weekendQueryBounds } from "@/lib/weekend";
import {
  weekendContentMetadata,
  weekendCrumb,
  weekendH1,
  weekendIntro,
  type WeekendCopyView,
} from "@/lib/weekend-copy";
import EventCard from "../../EventCard";
import EventPlansProvider from "../../EventPlansProvider";
import WeekendH1Text from "./WeekendH1Text";

export const revalidate = 1800;

export function generateStaticParams() {
  return CITY_LANDINGS.map((city) => ({ miasto: city.slug }));
}

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--coral)]";

const textLink = `underline decoration-[var(--line-2)] underline-offset-4 hover:text-white hover:decoration-current ${focusRing}`;

function Notice({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div
      className="rounded-[18px] px-6 py-16 text-center"
      style={{ border: "1px dashed var(--line-2)", background: "var(--ink-2)" }}
    >
      <p className="mono mb-4 text-xs uppercase" style={{ color: "var(--coral)", letterSpacing: ".16em" }}>
        {eyebrow}
      </p>
      <h2 className="m-0 font-black" style={{ fontSize: "clamp(28px, 4vw, 40px)", letterSpacing: "-.03em" }}>
        {title}
        <span className="dot-accent">.</span>
      </h2>
      <div className="mx-auto mt-4 max-w-md text-[16px] leading-relaxed" style={{ color: "var(--paper-dim)" }}>
        {children}
      </div>
    </div>
  );
}

async function loadCityWeekend(miasto: string) {
  const resolved = resolveCityParam(miasto);
  if (!resolved) notFound();
  if (resolved.redirect) permanentRedirect(`/trasy/${resolved.city.slug}/weekend`);
  const now = new Date();
  const bounds = weekendQueryBounds(now);
  const listing = await getCityWeekendEvents(
    resolved.city.name,
    bounds.start.toISOString(),
    bounds.endExclusive.toISOString(),
  );
  const selected = listing.ok ? selectWeekend(now, listing.events) : null;
  const view: WeekendCopyView = !listing.ok ? { kind: "unavailable" } : (selected ?? { kind: "empty" });
  return { city: resolved.city, now, view, events: selected?.events ?? [] };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ miasto: string }>;
}): Promise<Metadata> {
  const { miasto } = await params;
  const { city, now, view } = await loadCityWeekend(miasto);
  return weekendContentMetadata(city, view, now);
}

export default async function CityWeekendPage({ params }: { params: Promise<{ miasto: string }> }) {
  const { miasto } = await params;
  const { city, now, view, events } = await loadCityWeekend(miasto);
  const h1 = weekendH1(city, view);
  const crumb = weekendCrumb(view);
  const intro = weekendIntro(city, view, now);
  const openMic = openMicCityByName(city.name);
  const groups = groupEventsByMonth(events);
  const itemList =
    events.length > 0 ? { total: events.length, items: cityTourListItems(events) } : null;
  const pagePath = `/trasy/${city.slug}/weekend`;

  return (
    <>
      <JsonLd
        data={weekendPageGraph({
          cityName: city.name,
          cityPath: `/trasy/${city.slug}`,
          pagePath,
          crumb,
          listName: h1,
          listing: itemList,
        })}
      />
      <div className="band">
        <div className="mx-auto max-w-6xl">
          <Breadcrumbs
            lastItemClassName="whitespace-nowrap"
            crumbs={[
              { href: "/", label: "Start" },
              { href: "/trasy", label: "Trasy" },
              { href: `/trasy/${city.slug}`, label: city.name },
              { label: crumb },
            ]}
          />
          <header className="mb-4 lg:mb-8">
            <h1
              className="m-0 font-black leading-none"
              style={{ fontSize: "clamp(28px, 4vw, 44px)", letterSpacing: "-.025em" }}
            >
              <WeekendH1Text
                text={h1}
                range={view.kind === "later" ? formatWeekendRange(view.window, false) : null}
              />
              <span className="dot-accent">.</span>
            </h1>
            {intro ? (
              <p className="m-0 mt-4 max-w-2xl text-[15px] md:text-[17px]" style={{ color: "var(--paper-dim)" }}>
                {intro.before}
                <Link href={`/trasy/${city.slug}`} className={textLink}>
                  {intro.linkText}
                </Link>
                {intro.after}
              </p>
            ) : null}
            {openMic ? (
              <p className="m-0 mt-4 max-w-2xl text-[15px] md:text-[17px]" style={{ color: "var(--paper-dim)" }}>
                {"Szukasz open micu? "}
                <Link href={`/open-mic/${openMic.slug}`} className={textLink}>
                  {`Open mic ${city.name}`}
                </Link>
              </p>
            ) : null}
          </header>

          {view.kind === "unavailable" ? (
            <Notice eyebrow="trasy" title="Coś poszło nie tak">
              Nie udało się wczytać terminów. Odśwież stronę za chwilę.
            </Notice>
          ) : events.length > 0 ? (
            <EventPlansProvider eventIds={events.map((event) => event.id)}>
              <div className="flex flex-col gap-10">
                {groups.map((group) => (
                  <section key={group.key}>
                    <div className="mb-4 flex items-end justify-between gap-6">
                      <div className="flex flex-wrap items-baseline gap-4">
                        <h2
                          className="m-0 font-black leading-none"
                          style={{ fontSize: "clamp(24px, 3vw, 32px)", letterSpacing: "-.025em" }}
                        >
                          {group.label}
                          <span className="dot-accent">.</span>
                        </h2>
                        <span
                          className="mono text-xs uppercase"
                          style={{ color: "var(--paper-mute)", letterSpacing: ".16em" }}
                        >
                          {`${group.events.length} ${terminLabel(group.events.length)}`}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-col gap-3">
                      {group.events.map((event) => (
                        <EventCard key={event.id} event={event} now={now} />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </EventPlansProvider>
          ) : null}
        </div>
      </div>
    </>
  );
}
