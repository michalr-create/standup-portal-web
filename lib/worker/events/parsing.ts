export const EVENT_TYPES = new Set(["Event", "ComedyEvent", "TheaterEvent", "MusicEvent"]);
const LDJSON_RE = /<script[^>]*type=["']application\/ld\+json["'][^>]*>(.*?)<\/script>/gis;

export function parseDatetime(value: string | null | undefined): Date | null {
  if (!value) return null;
  let text = value.trim();
  if (text.endsWith("Z")) text = `${text.slice(0, -1)}+00:00`;
  const hasZone = /(?:Z|[+-]\d{2}:\d{2})$/.test(text);
  const parsed = new Date(hasZone ? text : `${text}+01:00`);
  // Naive datetimes are Europe/Warsaw. Fixed +01 is wrong across DST.
  if (!hasZone) return warsawNaive(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function warsawNaive(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] || 0);
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  const offset = warsawOffsetMinutes(new Date(utcGuess));
  const instant = new Date(utcGuess - offset * 60_000);
  if (Number.isNaN(instant.getTime())) return null;
  return instant;
}

function warsawOffsetMinutes(instant: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Warsaw",
    timeZoneName: "shortOffset",
    hour: "2-digit",
  }).formatToParts(instant);
  const name = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT+1";
  const match = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name);
  if (!match) return 60;
  const sign = match[1] === "-" ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3] || 0));
}

export function warsawParts(moment: Date): { date: string; hhmm: string; compact: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(moment);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const date = `${pick("year")}-${pick("month")}-${pick("day")}`;
  const hhmm = `${pick("hour")}:${pick("minute")}`;
  return { date, hhmm, compact: hhmm.replace(":", "") };
}

export function warsawWeekday(moment: Date): number {
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Warsaw", weekday: "short" }).format(moment);
  const map: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  return map[weekday] ?? 0;
}

export function priceAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(String(value).replaceAll(" ", "").replace(",", "."));
  if (!Number.isFinite(number) || number < 0 || number > 20000) return null;
  if (Number.isInteger(number)) return number;
  return Math.round(number * 100) / 100;
}

function flatten(data: unknown, out: Record<string, unknown>[]): void {
  if (Array.isArray(data)) {
    for (const item of data) flatten(item, out);
    return;
  }
  if (!data || typeof data !== "object") return;
  const node = data as Record<string, unknown>;
  out.push(node);
  const graph = node["@graph"];
  if (Array.isArray(graph) || (graph && typeof graph === "object")) flatten(graph, out);
}

export function iterLdNodes(html: string): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  for (const match of (html || "").matchAll(LDJSON_RE)) {
    try {
      flatten(JSON.parse(match[1] ?? ""), nodes);
    } catch {
      continue;
    }
  }
  return nodes;
}

export function isEventNode(node: Record<string, unknown>): boolean {
  const kind = node["@type"];
  if (Array.isArray(kind)) return kind.some((item) => EVENT_TYPES.has(String(item)));
  return EVENT_TYPES.has(String(kind));
}

export function performerNames(node: Record<string, unknown>): string[] {
  const performer = node.performer;
  const names: string[] = [];
  if (performer && typeof performer === "object" && !Array.isArray(performer)) {
    const name = (performer as { name?: unknown }).name;
    if (name) names.push(String(name));
  } else if (Array.isArray(performer)) {
    for (const item of performer) {
      if (item && typeof item === "object" && (item as { name?: unknown }).name) names.push(String((item as { name?: unknown }).name));
      else if (typeof item === "string") names.push(item);
    }
  } else if (typeof performer === "string") names.push(performer);
  return names;
}

export function locationParts(node: Record<string, unknown>): { city: string; venue: string; venueAddress: string | null } {
  let location = node.location ?? {};
  if (Array.isArray(location)) location = location[0] ?? {};
  if (!location || typeof location !== "object") return { city: "", venue: "", venueAddress: null };
  const loc = location as { name?: unknown; address?: unknown };
  const venue = String(loc.name || "").trim();
  const address = loc.address ?? {};
  if (typeof address === "string") return { city: address.trim(), venue, venueAddress: null };
  if (!address || typeof address !== "object") return { city: "", venue, venueAddress: null };
  const addr = address as { addressLocality?: unknown; streetAddress?: unknown; postalCode?: unknown };
  const city = String(addr.addressLocality || "").trim();
  const venueAddress = [String(addr.streetAddress || "").trim(), String(addr.postalCode || "").trim(), city].filter(Boolean).join(", ");
  return { city, venue, venueAddress: venueAddress || null };
}

export function offerPriceStatus(
  node: Record<string, unknown>,
  html = "",
): { priceFrom: number | null; status: string; currency: string } {
  const prices: number[] = [];
  const availability: string[] = [];
  let currency = "";
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (!value || typeof value !== "object") return;
    const offer = value as Record<string, unknown>;
    if (offer.priceCurrency && !currency) currency = String(offer.priceCurrency);
    if (offer.availability) availability.push(String(offer.availability));
    for (const key of ["lowPrice", "price"]) {
      const amount = priceAmount(offer[key]);
      if (amount !== null) {
        prices.push(amount);
        break;
      }
    }
    if (offer.offers) walk(offer.offers);
  };
  walk(node.offers);
  const blob = availability.join(" ");
  const page = (html || "").toLowerCase();
  const eventStatus = String(node.eventStatus || "");
  let status = "unknown";
  if (eventStatus.includes("EventCancelled") || page.includes("odwołane") || page.includes("odwolane")) status = "cancelled";
  else if (blob.includes("SoldOut") || blob.includes("OutOfStock") || page.includes("wyprzedane") || page.includes("brak bilet")) status = "sold_out";
  else if (["InStock", "LimitedAvailability", "PreOrder", "OnlineOnly"].some((token) => blob.includes(token))) status = "on_sale";
  return { priceFrom: prices.length ? Math.min(...prices) : null, status, currency: currency.length === 3 ? currency : "PLN" };
}

export function pickPageEvent(html: string, portalId?: string | null): Record<string, unknown> | null {
  const events = iterLdNodes(html).filter(isEventNode);
  if (events.length === 0) return null;
  const kindsOf = (node: Record<string, unknown>) => {
    const kind = node["@type"];
    return Array.isArray(kind) ? kind.map(String) : [String(kind)];
  };
  if (portalId) {
    for (const preferred of ["ComedyEvent", "Event"]) {
      for (const node of events) {
        if (String(node.url || "").includes(portalId) && kindsOf(node).includes(preferred)) return node;
      }
    }
    for (const node of events) {
      if (String(node.url || "").includes(portalId)) return node;
    }
  }
  for (const node of events) {
    if (kindsOf(node).includes("ComedyEvent")) return node;
  }
  return events[0] ?? null;
}
