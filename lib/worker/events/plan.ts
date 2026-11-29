import { providerBase } from "./external-ids.ts";
import type { ParsedShow } from "./kupbilecik.ts";
import { isOpenMic } from "./open-mic-cycles.ts";
import { warsawParts } from "./parsing.ts";
import { norm } from "./text-norm.ts";

export const PAST_GRACE_MS = 6 * 60 * 60 * 1000;
export const MATCH_WINDOW_MS = 90 * 60 * 1000;
export const KNOWN_STATUS = new Set(["on_sale", "sold_out", "cancelled"]);
export const INACTIVE_PROVIDERS = new Set(["bilety24"]);

export type IndexedEvent = {
  id: number | null;
  personId: number;
  personIds: number[];
  provider: string;
  externalId: string;
  baseId: string;
  startsAt: Date;
  city: string;
  venue: string;
  ticketUrl: string;
  title: string | null;
  status: string | null;
  venueAddress: string | null;
};

export type EventDraft = {
  personId: number;
  personIds: number[];
  title: string | null;
  startsAt: Date;
  city: string;
  venue: string;
  venueAddress: string | null;
  priceFrom: number | null;
  currency: string;
  status: string;
  ticketUrl: string;
  ticketProvider: string;
  externalId: string;
  baseId: string;
  imageUrl: string | null;
  eventId: number | null;
  storedExternalId: string | null;
  retireIds: number[];
  obsoleteLinks: [string, string][];
};

export type LinkDraft = {
  parentProvider: string;
  parentExternalId: string;
  ticketUrl: string;
  ticketProvider: string;
  externalId: string;
  isPrimary: boolean;
};

type Gig = {
  provider: string;
  baseId: string;
  events: IndexedEvent[];
};

type Decision = { kind: "update" | "link" | "insert" | "ambiguous"; gig: Gig | null };

export class Catalog {
  gigs = new Map<string, Gig>();
  byCityDate = new Map<string, Gig[]>();

  addEvent(event: IndexedEvent): void {
    const key = `${event.provider}\0${event.baseId}`;
    let gig = this.gigs.get(key);
    if (!gig) {
      gig = { provider: event.provider, baseId: event.baseId, events: [] };
      this.gigs.set(key, gig);
      const cityKey = `${norm(event.city)}\0${warsawParts(event.startsAt).date}`;
      const bucket = this.byCityDate.get(cityKey) ?? [];
      bucket.push(gig);
      this.byCityDate.set(cityKey, bucket);
    } else {
      gig.events = gig.events.filter(
        (row) => row.id !== event.id && row.externalId !== event.externalId && row.personId !== event.personId,
      );
    }
    gig.events.push(event);
  }

  replaceOccurrence(draft: EventDraft): void {
    const event: IndexedEvent = {
      id: draft.eventId,
      personId: draft.personId,
      personIds: draft.personIds,
      provider: draft.ticketProvider,
      externalId: draft.externalId,
      baseId: draft.baseId,
      startsAt: draft.startsAt,
      city: draft.city,
      venue: draft.venue,
      ticketUrl: draft.ticketUrl,
      title: draft.title,
      status: draft.status,
      venueAddress: draft.venueAddress,
    };
    const key = `${event.provider}\0${event.baseId}`;
    const gig = this.gigs.get(key);
    if (!gig) {
      const created = { provider: event.provider, baseId: event.baseId, events: [event] };
      this.gigs.set(key, created);
      const cityKey = `${norm(event.city)}\0${warsawParts(event.startsAt).date}`;
      const bucket = this.byCityDate.get(cityKey) ?? [];
      bucket.push(created);
      this.byCityDate.set(cityKey, bucket);
      return;
    }
    gig.events = [event];
  }

  match(show: ParsedShow): Decision {
    const own = this.gigs.get(`${show.provider}\0${show.portalId}`);
    if (own) return { kind: "update", gig: own };
    if (show.provider === "going" && show.secondaryId) {
      const byRundate = this.gigs.get(`going\0${show.secondaryId}`);
      if (byRundate) return { kind: "update", gig: byRundate };
    }
    if (show.provider === "kupbilecik") return { kind: "insert", gig: null };
    if (show.whiteLabel && /^\d+$/.test(show.portalId)) {
      const kupbilecik = this.gigs.get(`kupbilecik\0${show.portalId}`);
      if (kupbilecik) return { kind: "link", gig: kupbilecik };
    }
    if (!show.personIds.length || !show.city) return { kind: "insert", gig: null };
    const cityKey = `${norm(show.city)}\0${warsawParts(show.startsAt).date}`;
    const scored: { overlap: number; delta: number; venue: number; gig: Gig }[] = [];
    for (const gig of this.byCityDate.get(cityKey) ?? []) {
      if (gig.provider === show.provider && gig.baseId === show.portalId) continue;
      const gigPeople = new Set(gig.events.flatMap((event) => [event.personId, ...event.personIds]));
      const overlap = show.personIds.filter((id) => gigPeople.has(id)).length;
      if (overlap <= 0) continue;
      const delta = Math.abs(gig.events[0]!.startsAt.getTime() - show.startsAt.getTime());
      if (delta > MATCH_WINDOW_MS) continue;
      scored.push({ overlap, delta: -delta, venue: venueScore(show.venue, gig.events[0]?.venue ?? ""), gig });
    }
    if (!scored.length) return { kind: "insert", gig: null };
    scored.sort((a, b) => b.overlap - a.overlap || b.delta - a.delta || b.venue - a.venue);
    const best = scored[0]!;
    if (scored.length > 1) {
      const other = scored[1]!;
      if (other.overlap === best.overlap && other.delta === best.delta && other.venue === best.venue && other.gig !== best.gig) {
        const kup = scored.filter((item) => item.gig.provider === "kupbilecik" && item.overlap === best.overlap && item.delta === best.delta);
        if (kup.length === 1) return { kind: "link", gig: kup[0]!.gig };
        return { kind: "ambiguous", gig: null };
      }
    }
    return { kind: "link", gig: best.gig };
  }
}

function venueScore(left: string, right: string): number {
  const leftTokens = new Set(norm(left).split(" ").filter(Boolean));
  const rightTokens = new Set(norm(right).split(" ").filter(Boolean));
  if (!leftTokens.size || !rightTokens.size) return 0;
  let score = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) score += 1;
  return score;
}

export function indexRows(rows: Record<string, unknown>[], memberships: Record<number, number[]> = {}): Catalog {
  const catalog = new Catalog();
  for (const row of rows) {
    const startsRaw = row.starts_at;
    const startsAt = startsRaw instanceof Date ? startsRaw : parseStoredStart(startsRaw);
    if (!startsAt) continue;
    const personId = Number(row.person_id);
    const linked = [personId];
    const rowId = row.id == null ? null : Number(row.id);
    if (rowId != null) {
      for (const extra of memberships[rowId] ?? []) {
        if (!linked.includes(extra)) linked.push(extra);
      }
    }
    const provider = String(row.ticket_provider);
    const externalId = String(row.external_id);
    catalog.addEvent({
      id: rowId,
      personId,
      personIds: linked,
      provider,
      externalId,
      baseId: providerBase(provider, externalId),
      startsAt,
      city: String(row.city || ""),
      venue: String(row.venue || ""),
      ticketUrl: String(row.ticket_url || ""),
      title: row.title == null ? null : String(row.title),
      status: row.status == null ? null : String(row.status),
      venueAddress: row.venue_address == null ? null : String(row.venue_address),
    });
  }
  return catalog;
}

function parseStoredStart(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value.replace("Z", "+00:00"));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function mergedStatus(show: ParsedShow, previous: string | null): string {
  if (KNOWN_STATUS.has(show.status)) return show.status;
  if (previous && KNOWN_STATUS.has(previous)) return previous;
  return show.status || previous || "unknown";
}

export function occurrenceExternalId(show: ParsedShow, gig: Gig | null): string {
  if (!gig || gig.provider !== show.provider) return show.portalId;
  if (gig.baseId === show.portalId || gig.events.some((event) => event.externalId === show.portalId)) return show.portalId;
  return gig.baseId;
}

export function canonicalEvent(events: IndexedEvent[], targetExternalId: string): IndexedEvent {
  const exact = events.filter((event) => event.externalId === targetExternalId);
  const pool = exact.length ? exact : events;
  return [...pool].sort((a, b) => Number(a.id == null) - Number(b.id == null) || (a.id ?? 1e18) - (b.id ?? 1e18))[0]!;
}

function peopleFor(show: ParsedShow, gig: Gig | null): number[] {
  const incoming = show.reason === "ok" ? show.personIds : [];
  const existing: number[] = [];
  if (gig) {
    const ordered = [...gig.events].sort((a, b) => Number(a.id == null) - Number(b.id == null) || (a.id ?? 0) - (b.id ?? 0));
    for (const event of ordered) {
      for (const personId of [event.personId, ...event.personIds]) {
        if (!existing.includes(personId)) existing.push(personId);
      }
    }
  }
  const ordered: number[] = [];
  for (const personId of [...incoming, ...existing]) {
    if (!ordered.includes(personId)) ordered.push(personId);
  }
  return ordered;
}

function obsoleteLinks(show: ParsedShow, gig: Gig | null, target: string, people: number[]): [string, string][] {
  const keys: [string, string][] = [];
  const seen = new Set<string>();
  const add = (provider: string, externalId: string) => {
    const key = `${provider}\0${externalId}`;
    if (!externalId || externalId === target || seen.has(key)) return;
    seen.add(key);
    keys.push([provider, externalId]);
  };
  if (gig && gig.provider === show.provider) {
    for (const event of gig.events) add(event.provider, event.externalId);
  }
  if (show.provider === "going" && show.secondaryId) {
    for (const personId of people) add("going", `${show.secondaryId}:${personId}`);
  }
  return keys;
}

export function draftsForShow(show: ParsedShow, gig: Gig | null): EventDraft[] {
  const people = peopleFor(show, gig);
  if (!people.length) return [];
  const target = occurrenceExternalId(show, gig);
  if (!gig || gig.provider !== show.provider) {
    return [
      {
        personId: people[0]!,
        personIds: people,
        title: show.title || null,
        startsAt: show.startsAt,
        city: show.city,
        venue: show.venue || show.city || "nieznane",
        venueAddress: show.venueAddress,
        priceFrom: show.priceFrom,
        currency: show.currency || "PLN",
        status: KNOWN_STATUS.has(show.status) ? show.status : "on_sale",
        ticketUrl: show.ticketUrl,
        ticketProvider: show.provider,
        externalId: target,
        baseId: providerBase(show.provider, target),
        imageUrl: show.imageUrl || null,
        eventId: null,
        storedExternalId: null,
        retireIds: [],
        obsoleteLinks: [],
      },
    ];
  }
  const canonical = canonicalEvent(gig.events, target);
  const personId = people.includes(canonical.personId) ? canonical.personId : people[0]!;
  return [
    {
      personId,
      personIds: people,
      title: show.title || canonical.title,
      startsAt: show.startsAt,
      city: show.city || canonical.city,
      venue: show.venue || canonical.venue || show.city || canonical.city || "nieznane",
      venueAddress: show.venueAddress || canonical.venueAddress,
      priceFrom: show.priceFrom,
      currency: show.currency || "PLN",
      status: mergedStatus(show, canonical.status),
      ticketUrl: show.ticketUrl || canonical.ticketUrl,
      ticketProvider: canonical.provider,
      externalId: target,
      baseId: providerBase(canonical.provider, target),
      eventId: canonical.id,
      storedExternalId: canonical.externalId,
      retireIds: gig.events.map((event) => event.id).filter((id): id is number => id != null && id !== canonical.id),
      obsoleteLinks: obsoleteLinks(show, gig, target, people),
      imageUrl: show.imageUrl || null,
    },
  ];
}

export function primaryLink(draft: EventDraft): LinkDraft {
  return {
    parentProvider: draft.ticketProvider,
    parentExternalId: draft.externalId,
    ticketUrl: draft.ticketUrl,
    ticketProvider: draft.ticketProvider,
    externalId: draft.externalId,
    isPrimary: true,
  };
}

function secondaryExternalId(show: ParsedShow): string {
  if (show.provider === "going" && show.secondaryId) return show.secondaryId;
  return show.secondaryId || show.portalId;
}

export function secondaryLinks(show: ParsedShow, gig: Gig): LinkDraft[] {
  const event = canonicalEvent(gig.events, gig.baseId);
  const externalId = secondaryExternalId(show);
  const url = show.secondaryUrl || show.ticketUrl;
  if (!externalId || !url) return [];
  return [
    {
      parentProvider: event.provider,
      parentExternalId: event.externalId,
      ticketUrl: url,
      ticketProvider: show.provider,
      externalId,
      isPrimary: false,
    },
  ];
}

export function goingRundateLinks(show: ParsedShow, drafts: EventDraft[]): LinkDraft[] {
  if (show.provider !== "going" || !show.secondaryId || !show.secondaryUrl || !drafts.length) return [];
  const draft = drafts[0]!;
  if (show.secondaryId === draft.externalId) return [];
  return [
    {
      parentProvider: draft.ticketProvider,
      parentExternalId: draft.externalId,
      ticketUrl: show.secondaryUrl,
      ticketProvider: "going",
      externalId: show.secondaryId,
      isPrimary: false,
    },
  ];
}

export function planShow(
  show: ParsedShow,
  catalog: Catalog,
  now: Date,
): { drafts: EventDraft[]; links: LinkDraft[]; kind: string } {
  if (INACTIVE_PROVIDERS.has(show.provider) || show.reason === "skip") return { drafts: [], links: [], kind: "skip" };
  if (isOpenMic({ title: show.title, city: show.city, venue: show.venue, url: show.ticketUrl, startsAt: show.startsAt })) {
    return { drafts: [], links: [], kind: "open_mic" };
  }
  if (!show.portalId || !show.ticketUrl) return { drafts: [], links: [], kind: "incomplete" };
  const decision = catalog.match(show);
  if (decision.kind === "ambiguous") return { drafts: [], links: [], kind: "ambiguous" };
  const past = show.startsAt.getTime() < now.getTime() - PAST_GRACE_MS;
  if (decision.kind === "link" && decision.gig) {
    if (past) return { drafts: [], links: [], kind: "past" };
    return { drafts: [], links: secondaryLinks(show, decision.gig), kind: "linked" };
  }
  if (decision.kind === "update" && decision.gig) {
    const drafts = draftsForShow(show, decision.gig);
    return { drafts, links: [...drafts.map(primaryLink), ...goingRundateLinks(show, drafts)], kind: "update" };
  }
  if (show.reason !== "ok" || !show.personIds.length) return { drafts: [], links: [], kind: "unmatched" };
  if (!show.city) return { drafts: [], links: [], kind: "incomplete" };
  if (past) return { drafts: [], links: [], kind: "past" };
  const drafts = draftsForShow(show, null);
  return { drafts, links: [...drafts.map(primaryLink), ...goingRundateLinks(show, drafts)], kind: "insert" };
}

export function absorb(catalog: Catalog, drafts: EventDraft[]): void {
  for (const draft of drafts) catalog.replaceOccurrence(draft);
}
