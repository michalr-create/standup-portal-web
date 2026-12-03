import type { Metadata } from "next";
import { cityEventListName } from "./city-tour-copy.ts";
import { joinPerformerNames } from "./event-seo.ts";
import { warsawToday } from "./events.ts";
import { listingCountLabel } from "./listing-count.ts";
import { clipDescription, contentMetadata } from "./seo.ts";
import {
  formatWeekendRange,
  weekendRangeNeedsYear,
  type WeekendWindow,
} from "./weekend.ts";

/**
 * Title, H1, intro and meta description for /trasy/{slug}/weekend.
 * `inCity` is the full phrase ("w Warszawie", "we Wrocławiu"). Do not add another "w".
 * Title and H1 omit the year. A December/January jump keeps the year in the intro and the description.
 */

const META_TARGET = 155;
const CLOSER = "Pe\u0142ny kalendarz na parska.pl.";
const COUNT_WORD = { one: "wyst\u0119p", few: "wyst\u0119py", many: "wyst\u0119p\u00f3w" } as const;
const COUNT_WORDS = ["", "jeden", "dwa", "trzy", "cztery"] as const;

export type WeekendCopyEvent = {
  id: number;
  starts_at: string;
  title?: string | null;
  city?: string | null;
  venue?: string | null;
  people?: readonly { name: string; slug?: string | null }[] | null;
};

export type WeekendCopyCity = {
  slug: string;
  name: string;
  /** Full prepositional phrase. Do not prepend another "w". */
  inCity: string;
};

export type WeekendCopyView =
  | { kind: "this" | "later"; window: WeekendWindow; events: readonly WeekendCopyEvent[] }
  | { kind: "empty" }
  | { kind: "unavailable" };

function clean(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

function billedNames(event: WeekendCopyEvent): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const person of event.people ?? []) {
    const name = clean(person.name);
    if (!name) continue;
    const key = name.toLocaleLowerCase("pl");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

function showCount(total: number): string {
  return listingCountLabel({
    catalogTotal: total,
    shown: total,
    inView: total,
    word: COUNT_WORD,
    filtered: false,
    server: true,
  });
}

/** "grają cztery ogłoszone występy" — the verb follows Polish number agreement. */
export function weekendShowClause(count: number): string {
  const total = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  if (total === 1) return "gra jeden og\u0142oszony wyst\u0119p";
  if (total >= 2 && total <= 4) return `graj\u0105 ${COUNT_WORDS[total]} og\u0142oszone wyst\u0119py`;
  const mod10 = total % 10;
  const mod100 = total % 100;
  const few = mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14);
  if (few) return `graj\u0105 ${total} og\u0142oszone wyst\u0119py`;
  return `gra ${total} og\u0142oszonych wyst\u0119p\u00f3w`;
}

export function weekendH1(city: Pick<WeekendCopyCity, "inCity">, view: WeekendCopyView): string {
  if (view.kind === "later") {
    return `Stand-up w weekend ${formatWeekendRange(view.window, false)} ${city.inCity}`;
  }
  return `Stand-up w ten weekend ${city.inCity}`;
}

export function weekendDocumentTitle(city: Pick<WeekendCopyCity, "inCity">, view: WeekendCopyView): string {
  return `${weekendH1(city, view)} \u2014 terminy i bilety`;
}

/** Last breadcrumb. "Ten weekend", or "Weekend 15–17 stycznia" when that is a later window. */
export function weekendCrumb(view: WeekendCopyView): string {
  if (view.kind === "later") return `Weekend ${formatWeekendRange(view.window, false)}`;
  return "Ten weekend";
}

export type WeekendIntro = {
  before: string;
  linkText: string;
  after: string;
};

function calendarLink(city: Pick<WeekendCopyCity, "inCity">): string {
  return `stand-upu ${city.inCity}`;
}

export function weekendIntro(
  city: Pick<WeekendCopyCity, "inCity">,
  view: WeekendCopyView,
  now: Date,
): WeekendIntro | null {
  if (view.kind === "unavailable") return null;
  const linkText = calendarLink(city);
  if (view.kind === "empty") {
    return {
      before: `Na ten moment nie mamy og\u0142oszonych wyst\u0119p\u00f3w weekendowych ${city.inCity}. W tygodniu terminy s\u0105 na stronie `,
      linkText,
      after: ".",
    };
  }
  if (view.kind === "later") {
    const range = formatWeekendRange(view.window, weekendRangeNeedsYear(now, view.window));
    return {
      before: `W najbli\u017cszy weekend nie mamy jeszcze og\u0142oszonych wyst\u0119p\u00f3w ${city.inCity}. Poni\u017cej jest kolejny weekend z terminami: ${range}. Pe\u0142ny kalendarz, tak\u017ce w tygodniu, jest na stronie `,
      linkText,
      after: ".",
    };
  }
  const range = formatWeekendRange(view.window, weekendRangeNeedsYear(now, view.window));
  const clause = weekendShowClause(view.events.length);
  return {
    before: `W ten weekend (${range}) ${city.inCity} ${clause} stand-upu. Daty, miejsca i linki do bilet\u00f3w s\u0105 poni\u017cej. Pe\u0142ny kalendarz \u2014 tak\u017ce w tygodniu \u2014 jest na stronie `,
    linkText,
    after: ".",
  };
}

export function weekendIntroPlain(
  city: Pick<WeekendCopyCity, "inCity">,
  view: WeekendCopyView,
  now: Date,
): string {
  const intro = weekendIntro(city, view, now);
  if (!intro) return "";
  return `${intro.before}${intro.linkText}${intro.after}`;
}

function metaDay(iso: string, withYear: boolean): string {
  const ymd = warsawToday(new Date(iso));
  const [year, month, day] = ymd.split("-").map(Number);
  const monthName = [
    "stycznia",
    "lutego",
    "marca",
    "kwietnia",
    "maja",
    "czerwca",
    "lipca",
    "sierpnia",
    "wrze\u015bnia",
    "pa\u017adziernika",
    "listopada",
    "grudnia",
  ][month - 1] ?? "";
  const body = `${day} ${monthName}`;
  return withYear ? `${body} ${year}` : body;
}

function factCandidates(event: WeekendCopyEvent, now: Date): string[] {
  const eventYear = Number(warsawToday(new Date(event.starts_at)).slice(0, 4));
  const nowYear = Number(warsawToday(now).slice(0, 4));
  const date = metaDay(event.starts_at, eventYear !== nowYear);
  const names = billedNames(event);
  const venue = clean(event.venue);
  const out: string[] = [];
  if (names.length > 0) {
    const verb = names.length === 1 ? "gra" : "graj\u0105";
    const labels = names.length > 1 ? [joinPerformerNames(names), names[0] ?? ""] : [names[0] ?? ""];
    for (const label of labels) {
      if (!label) continue;
      if (venue) out.push(`${date} ${verb} ${label} w ${venue}.`);
      out.push(`${date} ${verb} ${label}.`);
    }
    return out;
  }
  const title = cityEventListName(event);
  if (title && title !== "Wyst\u0119p") {
    if (venue) out.push(`${date}: ${title} w ${venue}.`);
    out.push(`${date}: ${title}.`);
  }
  out.push(`${date}.`);
  return out;
}

function leadSentence(city: Pick<WeekendCopyCity, "inCity">, view: Extract<WeekendCopyView, { kind: "this" | "later" }>, now: Date): string {
  const count = showCount(view.events.length);
  if (view.kind === "later") {
    const range = formatWeekendRange(view.window, weekendRangeNeedsYear(now, view.window));
    return `Stand-up w weekend ${range} ${city.inCity}: ${count}, bilety.`;
  }
  return `Stand-up w ten weekend ${city.inCity}: ${count}, bilety.`;
}

function fitDescription(lead: string, facts: readonly string[]): string {
  for (const fact of facts) {
    const text = `${lead} ${fact} ${CLOSER}`;
    if (text.length <= META_TARGET) return text;
  }
  for (const fact of facts) {
    const text = `${lead} ${fact}`;
    if (text.length <= META_TARGET) return text;
  }
  const shortest = facts[facts.length - 1] ?? "";
  return clipDescription(`${lead} ${shortest} ${CLOSER}`, "");
}

/** Live facts: count, nearest date, name or title. Clipped the same way as a city page. */
export function weekendMetaDescription(
  city: Pick<WeekendCopyCity, "inCity">,
  view: WeekendCopyView,
  now: Date,
): string {
  if (view.kind === "empty") return clipDescription(weekendIntroPlain(city, view, now), "");
  if (view.kind === "unavailable" || view.events.length === 0) return "";
  const nearest = view.events[0];
  if (!nearest) return "";
  return fitDescription(leadSentence(city, view, now), factCandidates(nearest, now));
}

export function weekendContentMetadata(city: WeekendCopyCity, view: WeekendCopyView, now: Date): Metadata {
  const indexable = view.kind !== "empty";
  const description = view.kind === "unavailable" ? null : weekendMetaDescription(city, view, now);
  return contentMetadata({
    title: weekendDocumentTitle(city, view),
    description,
    fallbackDescription: `Nadchodz\u0105ce wyst\u0119py stand-up w ten weekend ${city.inCity}. Terminy i linki do bilet\u00f3w.`,
    pathname: `/trasy/${city.slug}/weekend`,
    robots: indexable ? { index: true, follow: true } : { index: false, follow: true },
  });
}

/** One line on /trasy/{slug}. Null when the weekend page would be noindex. */
export function weekendCityLinkLine(
  city: Pick<WeekendCopyCity, "slug" | "inCity">,
  pick: { kind: "this" | "later"; window: WeekendWindow },
): { href: string; prefix: string | null; label: string } {
  const href = `/trasy/${city.slug}/weekend`;
  if (pick.kind === "later") {
    return {
      href,
      prefix: null,
      label: `Najbli\u017cszy weekend z terminami: ${formatWeekendRange(pick.window, false)}`,
    };
  }
  return {
    href,
    prefix: "Szukasz planu na ten weekend?",
    label: `Stand-up w ten weekend ${city.inCity}`,
  };
}
