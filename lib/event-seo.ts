import { cityLandingByName } from "./city-landings.ts";
import { eventIsPast, formatEventDate, formatPrice, TICKET_PROVIDERS, ticketPortalDomain, type TicketProvider } from "./events.ts";
import { clipDescription, withSiteTitle } from "./seo.ts";

/**
 * Document title for /wystep/[id], without the layout's " — parska." suffix.
 * Full tag, suffix included, stays near 60 characters: drop ", bilety" or
 * ", wyprzedane" first. Names and cities are not abbreviated.
 */
const TITLE_LIMIT = 60;

const NAME_GLUE = new Set(["i", "oraz", "x"]);

/** Locatives that are not a regular ending. Multi-word names stay nominative. */
const PLACE_SPECIAL: Readonly<Record<string, string>> = {
  Opole: "Opolu",
  Koło: "Kole",
  Piła: "Pile",
  Gniezno: "Gnieźnie",
  Krosno: "Krośnie",
  Końskie: "Końskich",
  Jasło: "Jaśle",
  Jarosław: "Jarosławiu",
  Inowrocław: "Inowrocławiu",
  Jawor: "Jaworze",
  Wschowa: "Wschowie",
  Zakopane: "Zakopanem",
  Biała: "Białej",
  Kamienna: "Kamiennej",
  Jastrzębie: "Jastrzębiu",
  Ostróda: "Ostródzie",
  Stargard: "Stargardzie",
  Boguchwała: "Boguchwale",
  Błonie: "Błoniu",
  Reda: "Redzie",
  Nysa: "Nysie",
  Tuchola: "Tucholi",
  Złotoryja: "Złotoryi",
  Limanowa: "Limanowej",
  Włoszczowa: "Włoszczowej",
};

const VOWELS = "aąeęioóuy";

export type EventSeoPerson = {
  name: string;
};

export type EventSeoInput = {
  title: string | null;
  city: string;
  venue: string;
  venueAddress?: string | null;
  startsAt: string;
  priceFrom: number | null;
  currency: string;
  status: string;
  ticketProvider?: string | null;
  ticketUrl?: string | null;
  people: readonly EventSeoPerson[];
  now?: Date;
};

function fold(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("pl");
}

function clean(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

function personNames(people: readonly EventSeoPerson[]): string[] {
  return people.map((person) => person.name.trim()).filter(Boolean);
}

export function joinPerformerNames(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} i ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} i ${names[names.length - 1]}`;
}

function nameWords(names: readonly string[]): Set<string> {
  const words = new Set<string>();
  for (const name of names) {
    for (const token of fold(name).split(/[^\p{L}\p{N}]+/u)) {
      if (token) words.add(token);
    }
  }
  return words;
}

function tokensOf(value: string): string[] {
  return value.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** True when the text is only billed names, not a tour title. */
function isOnlyNames(value: string, names: readonly string[]): boolean {
  const folded = fold(value);
  if (!folded) return true;
  if (names.some((name) => fold(name) === folded)) return true;
  if (fold(joinPerformerNames(names)) === folded) return true;
  const words = nameWords(names);
  const tokens = tokensOf(value).filter((token) => !NAME_GLUE.has(fold(token)));
  return tokens.length > 0 && tokens.every((token) => words.has(fold(token)));
}

function tokenInName(token: string, name: string): boolean {
  const folded = fold(token);
  if (!folded) return false;
  return tokensOf(fold(name)).includes(folded);
}

/**
 * "Pacześ x Lotek Tour 2 - Lublin" is how that bill is searched.
 * The two tokens around "x" have to be words of two billed names.
 */
function crossBill(title: string, names: readonly string[]): string | null {
  const parts = title.split(" x ");
  if (parts.length !== 2) return null;
  const left = parts[0]?.trim().split(/\s+/).pop() ?? "";
  const right = parts[1]?.trim().split(/\s+/)[0] ?? "";
  if (left.length < 2 || right.length < 2) return null;
  const leftOwners = names
    .map((name, index) => (tokenInName(left, name) ? index : -1))
    .filter((index) => index >= 0);
  const rightOwners = names
    .map((name, index) => (tokenInName(right, name) ? index : -1))
    .filter((index) => index >= 0);
  if (leftOwners.length === 0 || rightOwners.length === 0) return null;
  const same = leftOwners.every((index) => rightOwners.includes(index)) && rightOwners.every((index) => leftOwners.includes(index));
  if (same) return null;
  return `${left} i ${right}`;
}

function stripTrailingCity(title: string, city: string): string {
  const trimmed = clean(title);
  const noteMatch = trimmed.match(/\s\/\/.*$/);
  const note = noteMatch?.[0] ?? "";
  let head = note ? trimmed.slice(0, trimmed.length - note.length).trim() : trimmed;
  const place = city.trim();
  if (place) {
    const folded = fold(place);
    const separators = [" \u2014 ", " \u2013 ", " - ", " / ", " | "];
    for (const separator of separators) {
      const index = head.lastIndexOf(separator);
      if (index < 0) continue;
      const tail = head.slice(index + separator.length).trim();
      const kept = head.slice(0, index).trim();
      if (kept && fold(tail) === folded) {
        head = kept;
        break;
      }
    }
  }
  if (!note) return head;
  return head ? `${head}${note}` : note.trim();
}

function withoutStandupPrefix(title: string): string {
  if (!/^stand-up:\s*/i.test(title)) return title.trim();
  return title.replace(/^stand-up:\s*/i, "").trim();
}

/** Event.name: tour title kept, repeated city and a bare "Stand-up:" prefix removed. */
export function eventSchemaName(title: string | null, city: string): string | null {
  const raw = clean(title);
  if (!raw) return null;
  const name = withoutStandupPrefix(stripTrailingCity(raw, city));
  return name || null;
}

function titleHead(title: string | null, city: string, names: readonly string[]): string {
  if (names.length === 1) return names[0] ?? "Występ";
  const raw = clean(title);
  if (names.length > 1) {
    const bill = raw ? crossBill(raw, names) : null;
    if (bill) return bill;
    const named = eventSchemaName(raw, city);
    if (named && !isOnlyNames(named, names)) return named;
    return joinPerformerNames(names);
  }
  return eventSchemaName(raw, city) || "Występ";
}

function warsawParts(iso: string): { day: string; month: string; year: string; hour: string; minute: string } | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Warsaw",
    day: "numeric",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  let hour = read("hour");
  if (hour === "24") hour = "00";
  const day = read("day");
  const month = read("month");
  const year = read("year");
  if (!day || !month || !year || !hour) return null;
  return { day: String(Number(day)), month, year, hour, minute: read("minute") };
}

function numericWarsawDate(iso: string): string {
  const parts = warsawParts(iso);
  if (!parts) return "";
  return `${parts.day}.${parts.month}.${parts.year}`;
}

function warsawClock(iso: string): string | null {
  const parts = warsawParts(iso);
  if (!parts) return null;
  if (parts.hour === "00" && parts.minute === "00") return null;
  return `${parts.hour}:${parts.minute}`;
}

function needsWe(word: string): boolean {
  const chars = [...word.toLocaleLowerCase("pl")];
  const first = chars[0] ?? "";
  const second = chars[1] ?? "";
  return (first === "w" || first === "f") && second !== "" && !VOWELS.includes(second);
}

function declineToken(word: string): string | null {
  const special = PLACE_SPECIAL[word];
  if (special) return special;
  const swap = (suffix: string, replacement: string) => word.slice(0, word.length - suffix.length) + replacement;
  if (word.endsWith("ko")) return swap("o", "u");
  if (word.endsWith("ój")) return swap("ój", "oju");
  if (word.endsWith("ść")) return swap("ść", "ściu");
  if (word.endsWith("iec")) return swap("iec", "cu");
  if (word.endsWith("ec")) return swap("ec", "cu");
  if (word.endsWith("ce")) return swap("ce", "cach");
  if (word.endsWith("ek")) return swap("ek", "ku");
  if (word.endsWith("ów")) return swap("ów", "owie");
  if (word.endsWith("ń")) return swap("ń", "niu");
  if (word.endsWith("yn")) return `${word}ie`;
  if (word.endsWith("in")) return `${word}ie`;
  if (word.endsWith("im")) return swap("im", "imiu");
  if (word.endsWith("om")) return swap("om", "omiu");
  if (word.endsWith("rze")) return swap("rze", "rzu");
  if (word.endsWith("ewo")) return swap("o", "ie");
  if (word.endsWith("owo")) return swap("o", "ie");
  if (word.endsWith("ew")) return `${word}ie`;
  if (word.endsWith("no")) return swap("o", "ie");
  if (word.endsWith("ica")) return swap("a", "y");
  if (word.endsWith("nia")) return word.slice(0, -1);
  if (word.endsWith("yna")) return swap("a", "ie");
  if (word.endsWith("mia")) return word.slice(0, -1);
  if (word.endsWith("awa")) return swap("a", "ie");
  if (word.endsWith("ka")) return swap("ka", "ce");
  if (word.endsWith("ża")) return swap("ża", "ży");
  if (word.endsWith("aj")) return swap("aj", "aju");
  if (word.endsWith("el")) return swap("el", "lu");
  if (word.endsWith("rz")) return `${word}u`;
  if (word.endsWith("dz")) return `${word}u`;
  if (word.endsWith("cz")) return `${word}u`;
  if (word.endsWith("sz")) return `${word}u`;
  if (word.endsWith("ż")) return `${word}u`;
  if (word.endsWith("g")) return `${word}u`;
  if (word.endsWith("k")) return swap("k", "ku");
  if (word.endsWith("c")) return `${word}u`;
  if (word.endsWith("l")) return `${word}u`;
  if (word.endsWith("m")) return swap("m", "mie");
  if (word.endsWith("an")) return `${word}ie`;
  if (word.endsWith("y") || word.endsWith("i")) return swap(word.slice(-1), "ach");
  return null;
}

/**
 * "w Poznaniu" / "we Wrocławiu" when the locative is regular or already approved
 * on a city landing. Null means the description should keep the nominative.
 */
export function eventCityPhrase(city: string): string | null {
  const name = clean(city);
  if (!name) return null;
  if (/\b(nad|pod|koło|k\/)\b/i.test(name)) return null;
  const landing = cityLandingByName(name);
  if (landing) return landing.inCity;
  if (name.includes(" ")) return null;
  const parts = name.split("-");
  if (parts.length > 1) {
    const declined = parts.map((part) => declineToken(part));
    if (declined.some((part) => !part)) return null;
    const phrase = declined.join("-");
    return `${needsWe(phrase) ? "we" : "w"} ${phrase}`;
  }
  const declined = declineToken(name);
  if (!declined) return null;
  return `${needsWe(declined) ? "we" : "w"} ${declined}`;
}

function knownProvider(provider: string | null | undefined): TicketProvider {
  const key = (provider ?? "").trim().toLowerCase();
  if ((TICKET_PROVIDERS as readonly string[]).includes(key)) return key as TicketProvider;
  return "other";
}

function portalDomain(provider: string | null | undefined, url: string | null | undefined): string {
  return ticketPortalDomain(knownProvider(provider), url ?? "");
}

function moneyAmount(price: number | null, currency: string): string | null {
  if (price == null || !Number.isFinite(price)) return null;
  const labeled = formatPrice(price, currency.trim() || "PLN");
  if (!labeled) return null;
  return labeled.replace(/^od\s+/, "");
}

function ticketLines(input: EventSeoInput, past: boolean): { plain: string; withStatus: string } {
  if (past) {
    const line = "Ten występ już się odbył.";
    return { plain: line, withStatus: line };
  }
  if (input.status === "cancelled") {
    const line = "Występ odwołany.";
    return { plain: line, withStatus: line };
  }
  const amount = moneyAmount(input.priceFrom, input.currency);
  const portal = portalDomain(input.ticketProvider, input.ticketUrl);
  let plain = "";
  if (amount && portal) plain = `Bilety od ${amount} na ${portal}.`;
  else if (portal) plain = `Bilety na ${portal}.`;
  else if (amount) plain = `Bilety od ${amount}.`;
  if (!plain) return { plain: "", withStatus: plain };
  if (input.status === "sold_out") return { plain, withStatus: plain.replace(/\.$/, " \u2014 wyprzedane.") };
  if (input.status === "on_sale") return { plain, withStatus: `${plain} W sprzedaży.` };
  return { plain, withStatus: plain };
}

const POSTAL_CODE = /\b(\d{2}-\d{3})\b/;

function venueStreet(address: string | null | undefined, city: string): string | null {
  const raw = clean(address);
  if (!raw) return null;
  const match = POSTAL_CODE.exec(raw);
  if (!match) return null;
  const street = raw.slice(0, match.index).replace(/[,\s]+$/g, "").trim();
  if (!street || fold(street) === fold(city)) return null;
  return street;
}

function shortenVenue(venue: string): string | null {
  const next = venue.replace(/\s+im\.\s+.*$/i, "").replace(/\s+imienia\s+.*$/i, "").trim();
  if (!next || next === venue) return null;
  return next;
}

function describe(names: string, place: string, date: string, time: string | null, venue: string, street: string | null, ticket: string): string {
  const when = time ? `, godz. ${time}` : "";
  const at = street ? `${venue}, ${street}` : venue;
  const tail = ticket ? ` ${ticket}` : "";
  return `${names}, stand-up${place}, ${date}${when}, ${at}.${tail}`.replace(/\s+/g, " ").trim();
}

function fitDescription(venue: string, street: string | null, place: string, names: string, date: string, time: string | null, plain: string, withStatus: string): string {
  const build = (venueText: string, includeStreet: boolean, ticket: string) =>
    describe(names, place, date, time, venueText, includeStreet ? street : null, ticket);

  let venueText = venue;
  let plainText = build(venueText, false, plain);
  if (plainText.length > 160) {
    const short = shortenVenue(venueText);
    if (short) {
      venueText = short;
      plainText = build(venueText, false, plain);
    }
  }
  const statusText = build(venueText, false, withStatus);
  const streetText = street ? build(venueText, true, plain) : plainText;
  const bothText = street ? build(venueText, true, withStatus) : statusText;

  if (plainText.length >= 140 && plainText.length <= 160) return plainText;
  if (plainText.length < 140) {
    if (statusText.length >= 140 && statusText.length <= 160) return statusText;
    if (bothText.length >= 140 && bothText.length <= 160) return bothText;
    if (streetText.length >= 140 && streetText.length <= 160) return streetText;
    const extra = [bothText, streetText, statusText, plainText].filter((line) => line.length <= 160);
    extra.sort((a, b) => b.length - a.length);
    return extra[0] ?? plainText;
  }
  const shorter = [statusText, streetText, bothText, plainText].filter((line) => line.length <= 160);
  if (shorter.length === 0) return clipDescription(plainText, plainText);
  shorter.sort((a, b) => b.length - a.length);
  return shorter[0] ?? plainText;
}

export function eventMetaTitle(input: EventSeoInput): string {
  const names = personNames(input.people);
  const head = titleHead(input.title, input.city, names);
  const date = numericWarsawDate(input.startsAt);
  const city = clean(input.city);
  const base = date && city ? `${head} \u2014 ${city}, ${date}` : city ? `${head} \u2014 ${city}` : head;
  const past = eventIsPast(input.startsAt, input.now ?? new Date());
  const suffix = past ? "" : input.status === "on_sale" ? ", bilety" : input.status === "sold_out" ? ", wyprzedane" : "";
  if (!suffix || withSiteTitle(`${base}${suffix}`).length > TITLE_LIMIT) return base;
  return `${base}${suffix}`;
}

export function eventMetaDescription(input: EventSeoInput): string {
  const names = personNames(input.people);
  const who = joinPerformerNames(names) || eventSchemaName(input.title, input.city) || "Występ";
  const city = clean(input.city);
  const phrase = eventCityPhrase(city);
  const place = phrase ? ` ${phrase}` : city ? `, ${city}` : "";
  const date = formatEventDate(input.startsAt);
  const time = warsawClock(input.startsAt);
  const venue = clean(input.venue);
  const past = eventIsPast(input.startsAt, input.now ?? new Date());
  const tickets = ticketLines(input, past);
  const text = fitDescription(venue, venueStreet(input.venueAddress, city), place, who, date, time, tickets.plain, tickets.withStatus);
  return text.length <= 160 ? text : clipDescription(text, text);
}

function schemaTicket(input: EventSeoInput, past: boolean): string | null {
  if (input.status === "cancelled") return "Występ odwołany.";
  if (past) return "Ten występ już się odbył.";
  if (input.status !== "on_sale" && input.status !== "sold_out") return null;
  const state = input.status === "on_sale" ? "w sprzedaży" : "wyprzedane";
  const portal = portalDomain(input.ticketProvider, input.ticketUrl);
  const amount = moneyAmount(input.priceFrom, input.currency);
  const onPortal = portal ? ` na ${portal}` : "";
  const cost = amount ? `, od ${amount}` : "";
  return `Bilety ${state}${onPortal}${cost}.`;
}

/** Facts only. Date and place stay on startDate and location, not in this text. */
export function eventSchemaDescription(input: EventSeoInput): string {
  const names = personNames(input.people);
  const sentences = ["Występ stand-upowy."];
  const tour = eventSchemaName(input.title, input.city);
  if (tour && !isOnlyNames(tour, names)) sentences.push(`${tour}.`);
  if (names.length > 0) sentences.push(`W obsadzie ${joinPerformerNames(names)}.`);
  const past = eventIsPast(input.startsAt, input.now ?? new Date());
  const ticket = schemaTicket(input, past);
  if (ticket) sentences.push(ticket);
  return sentences.join(" ");
}
