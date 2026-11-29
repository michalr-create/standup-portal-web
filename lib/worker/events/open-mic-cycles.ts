import { parseDatetime, warsawWeekday } from "./parsing.ts";
import { norm } from "./text-norm.ts";

export const OPEN_MIC_SEARCH_QUERIES = ["open mic", "open-mic", "big mic"] as const;
export const OPEN_MIC_DB_IDS = [12488, 22600] as const;
export const PUBLISHABLE = new Set(["active", "to_verify"]);

const PHRASE_RE = /(?<![a-z0-9])(?:open(?:[\s-]*)mic|big(?:[\s-]*)mic)(?![a-z0-9])/;

export type KnownCycle = {
  openMicId: number;
  city: string;
  venues: string[];
  titleRe: string;
  weekdays?: number[];
  excludeRe?: string;
};

export const KNOWN_CYCLES: KnownCycle[] = [
  { openMicId: 1, city: "Warszawa", venues: ["Resort Komedii"], titleRe: "stand[\\s-]*up polska" },
  { openMicId: 2, city: "Warszawa", venues: ["Świetlica Wolności"], titleRe: "warsaw stand[\\s-]*up", weekdays: [4] },
  { openMicId: 3, city: "Warszawa", venues: ["Świetlica Wolności"], titleRe: "warsaw stand[\\s-]*up", weekdays: [5] },
  { openMicId: 4, city: "Warszawa", venues: ["City24 Restaurant Grill & Bar", "Klub OCZKI"], titleRe: "niedziela na wesolo" },
  { openMicId: 5, city: "Warszawa", venues: ["City24 Restaurant Grill & Bar", "Arcade Bee"], titleRe: "poniedzialek na wesolo" },
  { openMicId: 6, city: "Warszawa", venues: ["New Vegas Club"], titleRe: "uwaga" },
  { openMicId: 7, city: "Warszawa", venues: ["Piętro Niżej"], titleRe: "fresh events" },
  { openMicId: 8, city: "Warszawa", venues: ["Bazar Klub"], titleRe: "zalewski" },
  { openMicId: 13, city: "Kraków", venues: ["Pub 103,8 FM"], titleRe: "comedy lab", weekdays: [2] },
  { openMicId: 14, city: "Kraków", venues: ["Pub 103,8 FM"], titleRe: "comedy lab", weekdays: [6] },
  { openMicId: 17, city: "Wrocław", venues: ["Klub Wędrówki"], titleRe: "(?<![a-z0-9])sumo(?![a-z0-9])" },
  { openMicId: 18, city: "Wrocław", venues: ["Czeski Film"], titleRe: "social komedia" },
  { openMicId: 19, city: "Wrocław", venues: ["Czeski Film"], titleRe: "open[\\s-]*mic" },
  { openMicId: 20, city: "Wrocław", venues: ["Dziady i Koktajle"], titleRe: "dziadowski" },
  { openMicId: 22, city: "Poznań", venues: ["Szczęście Drink Bar"], titleRe: "kancelaria" },
  { openMicId: 23, city: "Poznań", venues: ["3ecia Strona Baru"], titleRe: "stramik" },
  { openMicId: 24, city: "Poznań", venues: ["Klub Miasto"], titleRe: "stand[\\s-]*up poznan" },
  { openMicId: 26, city: "Gdańsk", venues: ["Loft"], titleRe: "open[\\s-]*mic" },
  { openMicId: 27, city: "Gdańsk", venues: ["Pub 107"], titleRe: "sruba|gozdziewski" },
  { openMicId: 28, city: "Gdańsk", venues: ["Cesky Port"], titleRe: "sruba|gozdziewski" },
  { openMicId: 29, city: "Gdynia", venues: ["PIF PAF"], titleRe: "pif paf" },
  { openMicId: 30, city: "Sopot", venues: ["Avangarda"], titleRe: "glodnych" },
  { openMicId: 31, city: "Łódź", venues: ["Przechowalnia"], titleRe: "manufaktura" },
  { openMicId: 32, city: "Łódź", venues: ["Przechowalnia"], titleRe: "zartowalem" },
  { openMicId: 33, city: "Łódź", venues: ["KIJ"], titleRe: "komik out" },
  { openMicId: 34, city: "Gliwice", venues: ["Dobry Zbeer"], titleRe: "open[\\s-]*mic" },
  { openMicId: 38, city: "Lublin", venues: ["Pub Just Crafted"], titleRe: "open[\\s-]*mic", excludeRe: "english" },
  { openMicId: 39, city: "Lublin", venues: ["Pub Just Crafted"], titleRe: "english" },
  { openMicId: 40, city: "Szczecin", venues: ["Exp Pub"], titleRe: "ekspedycja" },
  { openMicId: 43, city: "Białystok", venues: ["Zmiana Klimatu"], titleRe: "bialystok" },
  { openMicId: 44, city: "Rzeszów", venues: ["Pub K20"], titleRe: "rzeszow" },
  { openMicId: 45, city: "Olsztyn", venues: ["Carpenter"], titleRe: "warmia" },
  { openMicId: 47, city: "Kielce", venues: ["Applause"], titleRe: "kielce" },
  { openMicId: 48, city: "Zielona Góra", venues: ["Piwnica Teatru 4 Kąty"], titleRe: "kozie|open[\\s-]*mic" },
  { openMicId: 49, city: "Legnica", venues: ["Pub Pan-Da"], titleRe: "open[\\s-]*mic" },
];

function tokens(value: string): string[] {
  return value.split(" ").filter(Boolean);
}

export function corePlace(value: string | null | undefined): string {
  return norm((value || "").replace(/\([^)]*\)/g, " ")).replaceAll("-", " ");
}

export function tokenContains(left: string, right: string): boolean {
  const a = tokens(left);
  const b = tokens(right);
  if (!a.length || !b.length) return false;
  if (a.join(" ") === b.join(" ")) return true;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  const joined = shorter.join("").length;
  if (shorter.length === 1 && joined < 6) return false;
  if (joined < 4) return false;
  const width = shorter.length;
  for (let index = 0; index <= longer.length - width; index += 1) {
    if (longer.slice(index, index + width).join(" ") === shorter.join(" ")) return true;
  }
  return false;
}

export function placesMatch(left: string | null | undefined, right: string | null | undefined): boolean {
  if (tokenContains(corePlace(left), corePlace(right))) return true;
  return tokenContains(corePlace(left), norm(right).replaceAll("-", " "));
}

export function citiesMatch(left: string | null | undefined, right: string | null | undefined): boolean {
  return tokenContains(corePlace(left), corePlace(right));
}

function eventSlug(url: string | null | undefined): string {
  const path = (url || "").split("?")[0]?.split("#")[0]?.replace(/\/+$/, "") ?? "";
  const parts = path.split("/");
  return parts[parts.length - 1] ?? "";
}

function blob(title: string | null | undefined, url: string | null | undefined): string {
  return norm(`${title || ""} ${eventSlug(url)}`);
}

export function phraseMatch(title: string | null | undefined, url = ""): boolean {
  return PHRASE_RE.test(blob(title, url));
}

export type OpenMicInput = {
  title?: string | null;
  city?: string | null;
  venue?: string | null;
  url?: string | null;
  startsAt?: Date | null;
};

export function cycleMatches(cycle: KnownCycle, input: OpenMicInput): boolean {
  if (!citiesMatch(input.city, cycle.city)) return false;
  if (!cycle.venues.some((venue) => placesMatch(input.venue, venue))) return false;
  const text = blob(input.title, input.url);
  if (!new RegExp(cycle.titleRe).test(text)) return false;
  if (cycle.excludeRe && new RegExp(cycle.excludeRe).test(text)) return false;
  if (cycle.weekdays && (input.startsAt == null || !cycle.weekdays.includes(warsawWeekday(input.startsAt)))) return false;
  return true;
}

export function matchingCycles(input: OpenMicInput): KnownCycle[] {
  return KNOWN_CYCLES.filter((cycle) => cycleMatches(cycle, input));
}

export function isOpenMic(input: OpenMicInput): boolean {
  if (phraseMatch(input.title, input.url ?? "")) return true;
  return matchingCycles(input).length > 0;
}

export function eventRowIsOpenMic(row: Record<string, unknown>): boolean {
  const starts = row.starts_at;
  return isOpenMic({
    title: String(row.title || ""),
    city: String(row.city || ""),
    venue: String(row.venue || ""),
    url: String(row.ticket_url || row.url || ""),
    startsAt: typeof starts === "string" ? parseDatetime(starts) : null,
  });
}

export function assignOpenMic(
  input: OpenMicInput & { cycles: Record<string, unknown>[] },
): { openMicId: number | null; moderation: "approved" | "pending" } {
  let venueHits = input.cycles.filter((row) => {
    if (row.id == null) return false;
    return citiesMatch(input.city, String(row.city || "")) && placesMatch(input.venue, String(row.venue || ""));
  });
  const knownIds = new Set(matchingCycles(input).map((cycle) => cycle.openMicId));
  if (knownIds.size) {
    const narrowed = venueHits.filter((row) => knownIds.has(Number(row.id)));
    if (narrowed.length) venueHits = narrowed;
  }
  if (venueHits.length !== 1 || !PUBLISHABLE.has(String(venueHits[0]?.status || ""))) {
    return { openMicId: null, moderation: "pending" };
  }
  const cycleId = Number(venueHits[0]?.id);
  const ruled = KNOWN_CYCLES.some((cycle) => cycle.openMicId === cycleId);
  if (ruled && !knownIds.has(cycleId) && !phraseMatch(input.title, input.url ?? "")) {
    return { openMicId: null, moderation: "pending" };
  }
  return { openMicId: cycleId, moderation: "approved" };
}

export function mapTicketStatus(eventStatus = "", availability = "", hint = ""): string {
  const flat = norm(`${eventStatus} ${availability} ${hint}`).replaceAll("-", "").replaceAll(" ", "");
  if (flat.includes("eventcancelled") || flat.includes("odwolane")) return "cancelled";
  if (["soldout", "outofstock", "wyprzedane", "brakbilet"].some((token) => flat.includes(token))) return "sold_out";
  if (["eventscheduled", "instock", "limitedavailability", "preorder"].some((token) => flat.includes(token))) return "on_sale";
  return "unknown";
}
