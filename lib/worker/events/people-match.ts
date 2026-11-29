import { PEOPLE_ALIASES } from "./people-aliases.ts";
import { norm } from "./text-norm.ts";

export const AMBIGUOUS = new Set(["gajda", "mazur", "dabrowski", "kwiatkowski", "pajak", "adamczyk", "chmiel", "grabowski"]);

export const SKIP_TITLE_FRAGMENTS = [
  "voucher",
  "open mic",
  "mama na obrotach",
  "klub komediowy",
  "stand-up polska",
  "uwaga! zarty",
  "uwaga! żarty",
  "iluzjonista",
] as const;

export type MatchResult = { personIds: number[]; reason: "ok" | "unmatched" | "skip" };

export class PeopleMatcher {
  private readonly keys: [string, number][];
  private readonly skip: string[];

  constructor(mapping: Record<string, number>, skipFragments: readonly string[] = SKIP_TITLE_FRAGMENTS) {
    this.keys = Object.entries(mapping).sort((a, b) => b[0].length - a[0].length);
    this.skip = skipFragments.map((fragment) => norm(fragment)).filter(Boolean);
  }

  match(text: string | null | undefined): MatchResult {
    const blob = norm(text);
    if (!blob) return { personIds: [], reason: "unmatched" };
    for (const fragment of this.skip) {
      if (fragment && blob.includes(fragment)) return { personIds: [], reason: "skip" };
    }
    const candidates: [number, number, number][] = [];
    for (const [key, personId] of this.keys) {
      let start = 0;
      while (start <= blob.length) {
        const found = blob.indexOf(key, start);
        if (found < 0) break;
        const end = found + key.length;
        const beforeOk = found === 0 || blob[found - 1] === " ";
        const afterOk = end === blob.length || blob[end] === " ";
        if (beforeOk && afterOk) candidates.push([found, end, personId]);
        start = found + 1;
      }
    }
    const chosen: [number, number, number][] = [];
    const ranked = [...candidates].sort((a, b) => b[1] - b[0] - (a[1] - a[0]) || a[0] - b[0]);
    for (const [start, end, personId] of ranked) {
      if (chosen.some(([otherStart, otherEnd]) => !(end <= otherStart || start >= otherEnd))) continue;
      chosen.push([start, end, personId]);
    }
    const ordered: number[] = [];
    for (const [, , personId] of [...chosen].sort((a, b) => a[0] - b[0])) {
      if (!ordered.includes(personId)) ordered.push(personId);
    }
    if (ordered.length === 0) return { personIds: [], reason: "unmatched" };
    return { personIds: ordered, reason: "ok" };
  }
}

export function loadAliasMapping(raw: Record<string, number> = PEOPLE_ALIASES): Record<string, number> {
  const mapping: Record<string, number> = {};
  const blocked = new Set<string>();
  for (const [key, personId] of Object.entries(raw)) {
    const normalized = norm(String(key));
    if (!normalized || AMBIGUOUS.has(normalized) || blocked.has(normalized)) continue;
    const current = mapping[normalized];
    if (current !== undefined && current !== personId) {
      delete mapping[normalized];
      blocked.add(normalized);
      continue;
    }
    mapping[normalized] = personId;
  }
  return mapping;
}

export function addPeopleNames(
  mapping: Record<string, number>,
  people: { id?: number | null; name?: string | null }[],
): Record<string, number> {
  const known = new Set(people.map((person) => person.id).filter((id): id is number => id != null));
  const next: Record<string, number> = known.size
    ? Object.fromEntries(Object.entries(mapping).filter(([, personId]) => known.has(personId)))
    : { ...mapping };
  const surnames = new Map<string, Set<number>>();
  for (const person of people) {
    if (person.id == null) continue;
    const full = norm(person.name || "");
    if (!full) continue;
    if (next[full] === undefined) next[full] = person.id;
    const tokens = full.split(" ");
    if (tokens.length < 2) continue;
    const last = tokens[tokens.length - 1] ?? "";
    if (last.length < 6 || AMBIGUOUS.has(last)) continue;
    const bucket = surnames.get(last) ?? new Set<number>();
    bucket.add(person.id);
    surnames.set(last, bucket);
  }
  for (const [last, personIds] of surnames) {
    if (personIds.size !== 1) continue;
    if (next[last] === undefined) next[last] = [...personIds][0]!;
  }
  return next;
}

export function buildMatcher(people?: { id?: number | null; name?: string | null }[] | null): PeopleMatcher {
  let mapping = loadAliasMapping();
  if (people && people.length) mapping = addPeopleNames(mapping, people);
  return new PeopleMatcher(mapping);
}
