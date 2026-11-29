export const LEGACY_SHORT_MAX_SECONDS = 60;
export const YOUTUBE_SHORT_MAX_SECONDS = 180;
export const SHORT_FORM_MEDIAN_SECONDS = 10 * 60;
export const RECENT_EPISODES = 40;
export const MIN_PATTERN_SUPPORT = 3;
export const PATTERN_SHARE = 0.6;
export const EXACT_MIDDLE_SHARE = 0.8;
export const PERSON_SHARE = 0.8;
export const CATEGORY_AGREEMENT = 0.8;
export const MIN_SHOW_NAME_CHARS = 4;

const GENERIC_TOKENS = new Set(["podcast", "show", "live", "standup", "stand", "komik", "komedia", "festiwal", "youtube", "official"]);
const EPISODE_WORDS = new Set(["odc", "odcinek", "ep", "episode", "vol", "volume"]);
const GUEST_BOUNDARY = new Set(["gosc", "gosci", "goscie", "guest", "guests", "feat", "ft", "featuring", "x"]);
const BETWEEN_NAMES = new Set(["i", "oraz", "and"]);
const BLOCK_RE = /\b(?:specjal|special|kulisy|kulisami|trailer|fragment|relacja|relacje|zapowiedz\w*|kompilacja|insajd|best of|najlepsze momenty)\b/;

export type PersonRef = { personId: number; name: string };
export type ShowRef = { showId: number; name: string; categoryId: number | null };
export type EpisodeExample = {
  showId: number;
  title: string;
  categoryId: number | null;
  publishedAt: string | null;
  personIds: number[];
  durationSeconds?: number | null;
  contentType?: string | null;
};
export type ShowPattern = {
  showId: number;
  categoryId: number | null;
  kind: "episode" | "name_plus";
  prefix: string[];
  suffix: string[];
  requireExactMiddle: boolean;
  showNameTokens: string[];
  consistentPersonIds: number[];
  support: number;
  episodeSlot: boolean;
};
export type IngestContext = {
  shortsCategoryId: number | null;
  shows: ShowRef[];
  patterns: ShowPattern[];
  showDefaultPeople: Record<number, number[]>;
  people: PersonRef[];
  shortFormShowIds: Set<number>;
  /** Phrase → person id. Multi-word aliases (piotrek szumowski) are added to the name index. */
  aliases?: Record<string, number>;
};
export type Decision = {
  status: string;
  reason: string;
  categoryId?: number | null;
  showId?: number | null;
  contentType?: string | null;
  personIds: number[];
  unknownGuests: string[];
};

export function fold(text: string | null | undefined): string {
  let raw = (text || "").toLowerCase().replaceAll("ł", "l").normalize("NFD");
  raw = [...raw].filter((ch) => !/\p{M}/u.test(ch)).join("");
  raw = raw.replace(/[^a-z0-9#\s]/g, " ");
  return raw.replace(/\s+/g, " ").trim();
}

export function skeletonTokens(text: string | null | undefined): string[] {
  let folded = fold(text);
  folded = folded.replace(/#+(?=\d)/g, "");
  folded = folded.replace(/\d+/g, "#").replace(/#+/g, "#");
  return folded.split(" ").filter(Boolean);
}

export function showNameTokens(name: string | null | undefined): string[] {
  return skeletonTokens((name || "").replace(/\s*\([^)]*\)\s*/g, " "));
}

export function isShortsUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && url.toLowerCase().includes("/shorts/");
}

function positiveDuration(seconds: unknown): number | null {
  if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds <= 0) return null;
  return seconds;
}

export function isLegacyShortDuration(seconds: unknown): boolean {
  const value = positiveDuration(seconds);
  return value !== null && value <= LEGACY_SHORT_MAX_SECONDS;
}

export function isYoutubeShortDuration(seconds: unknown): boolean {
  const value = positiveDuration(seconds);
  return value !== null && value <= YOUTUBE_SHORT_MAX_SECONDS;
}

export function medianDuration(values: Iterable<unknown>): number | null {
  const cleaned: number[] = [];
  for (const value of values) {
    const seconds = positiveDuration(value);
    if (seconds !== null) cleaned.push(seconds);
  }
  if (!cleaned.length) return null;
  cleaned.sort((a, b) => a - b);
  const mid = Math.floor(cleaned.length / 2);
  if (cleaned.length % 2 === 1) return cleaned[mid]!;
  return (cleaned[mid - 1]! + cleaned[mid]!) / 2;
}

export function shortFormShowIds(episodes: EpisodeExample[]): Set<number> {
  const grouped = new Map<number, number[]>();
  for (const episode of episodes) {
    if (episode.contentType === "short") continue;
    const seconds = positiveDuration(episode.durationSeconds);
    if (seconds === null) continue;
    const bucket = grouped.get(episode.showId) ?? [];
    bucket.push(seconds);
    grouped.set(episode.showId, bucket);
  }
  const found = new Set<number>();
  for (const [showId, samples] of grouped) {
    const median = medianDuration(samples);
    if (median !== null && median < SHORT_FORM_MEDIAN_SECONDS) found.add(showId);
  }
  return found;
}

export function needsShowPatterns(url: string | null | undefined, durationSeconds: unknown): boolean {
  if (isShortsUrl(url) || isLegacyShortDuration(durationSeconds)) return false;
  return true;
}

export function formatDecisionLine(externalId: unknown, decision: Decision, durationSeconds?: number | null): string {
  const parts = ["DECISION", `external_id=${externalId}`, `status=${decision.status}`, `reason=${decision.reason}`];
  if (decision.categoryId != null) parts.push(`category_id=${decision.categoryId}`);
  if (decision.contentType === "short") parts.push("show_id=null");
  else if (decision.showId != null) parts.push(`show_id=${decision.showId}`);
  if (decision.contentType) parts.push(`content_type=${decision.contentType}`);
  if (durationSeconds != null) parts.push(`duration_seconds=${durationSeconds}`);
  if (decision.personIds.length) parts.push(`person_ids=${decision.personIds.join(",")}`);
  if (decision.unknownGuests.length) parts.push(`unknown_guests=[${decision.unknownGuests.join(", ")}]`);
  return parts.join(" ");
}

function cleanIds(personIds: Iterable<unknown>): number[] {
  const cleaned: number[] = [];
  for (const personId of personIds) {
    if (typeof personId !== "number" || !Number.isInteger(personId)) continue;
    if (!cleaned.includes(personId)) cleaned.push(personId);
  }
  return cleaned.sort((a, b) => a - b);
}

function emptyDecision(status: string, reason: string, extra: Partial<Decision> = {}): Decision {
  return { status, reason, personIds: [], unknownGuests: [], ...extra };
}

export function learnPatterns(shows: ShowRef[], episodes: EpisodeExample[], people: PersonRef[] = []): ShowPattern[] {
  const byShow = new Map<number, EpisodeExample[]>();
  for (const episode of episodes) {
    const bucket = byShow.get(episode.showId) ?? [];
    bucket.push(episode);
    byShow.set(episode.showId, bucket);
  }
  const peopleIndex = indexPeople(people);
  const learned: ShowPattern[] = [];
  for (const show of shows) {
    const anchors = recentAnchors(show, byShow.get(show.showId) ?? []);
    const episodePattern = learnEpisodePattern(show, anchors);
    if (episodePattern) {
      learned.push(episodePattern);
      continue;
    }
    const namePlus = learnNamePlusPattern(show, anchors, peopleIndex);
    if (namePlus) learned.push(namePlus);
  }
  return learned;
}

function approveShort(context: IngestContext, sourcePeople: number[], reason: string): Decision {
  if (context.shortsCategoryId == null) return emptyDecision("pending", "pending_shorts_category_missing");
  return emptyDecision("approved", reason, {
    categoryId: context.shortsCategoryId,
    showId: null,
    contentType: "short",
    personIds: sourcePeople,
  });
}

function isMidLengthShort(durationSeconds: unknown): boolean {
  const value = positiveDuration(durationSeconds);
  return value !== null && value > LEGACY_SHORT_MAX_SECONDS && value <= YOUTUBE_SHORT_MAX_SECONDS;
}

export function expandPeople(people: PersonRef[], aliases: Record<string, number> = {}): PersonRef[] {
  const known = new Set(people.map((person) => person.personId));
  const extra: PersonRef[] = [];
  for (const [key, personId] of Object.entries(aliases)) {
    if (!known.has(personId)) continue;
    const tokens = skeletonTokens(key);
    if (tokens.length < 2) continue;
    extra.push({ personId, name: key });
  }
  return extra.length ? [...people, ...extra] : people;
}

export function mentionedPeople(tokens: string[], people: PersonRef[]): number[] {
  const index = indexPeople(people);
  const found: number[] = [];
  let at = 0;
  while (at < tokens.length) {
    if (BETWEEN_NAMES.has(tokens[at]!) || GUEST_BOUNDARY.has(tokens[at]!)) {
      at += 1;
      continue;
    }
    const match = longestPerson(tokens, at, index);
    if (match && match !== "ambiguous") {
      found.push(match[0]);
      at += match[1];
      continue;
    }
    const token = tokens[at]!;
    const surname = uniqueSurname(token, people);
    const nextSurname = at + 1 < tokens.length ? uniqueSurname(tokens[at + 1]!, people) : null;
    // "Wojciech Fiedorczuk": Wojciech is also someone's surname, but the next
    // token is a different person's surname, so this token is a first name.
    if (surname != null && token.length >= 4 && (nextSurname == null || nextSurname === surname)) {
      found.push(surname);
      at += 1;
      continue;
    }
    at += 1;
  }
  return found;
}

function withTitlePeople(decision: Decision, title: string | null | undefined, people: PersonRef[]): Decision {
  const extra = mentionedPeople(skeletonTokens(title), people);
  if (!extra.length) return decision;
  return { ...decision, personIds: cleanIds(new Set([...decision.personIds, ...extra])) };
}

export function decideItem(input: {
  url?: string | null;
  title?: string | null;
  durationSeconds?: number | null;
  sourceShowId?: number | null;
  sourcePersonIds?: Iterable<unknown>;
  context: IngestContext;
}): Decision {
  const people = expandPeople(input.context.people, input.context.aliases ?? {});
  const context = { ...input.context, people };
  const sourcePeople = cleanIds(input.sourcePersonIds ?? []);
  if (isShortsUrl(input.url)) return withTitlePeople(approveShort(context, sourcePeople, "short_url"), input.title, people);
  if (isLegacyShortDuration(input.durationSeconds)) return withTitlePeople(approveShort(context, sourcePeople, "short_duration"), input.title, people);
  const midLength = isMidLengthShort(input.durationSeconds);
  if (midLength && input.sourceShowId != null && !context.shortFormShowIds.has(input.sourceShowId)) {
    return withTitlePeople(approveShort(context, sourcePeople, "short_up_to_3min"), input.title, people);
  }
  const decision = decideShowEpisode({
    title: input.title,
    sourceShowId: input.sourceShowId,
    sourcePeople,
    context,
    onlyShortForm: midLength,
  });
  if (midLength && decision.status === "approved" && (decision.showId == null || !context.shortFormShowIds.has(decision.showId))) {
    return withTitlePeople(approveShort(context, sourcePeople, "short_up_to_3min"), input.title, people);
  }
  if (midLength && input.sourceShowId == null && decision.reason === "pending_no_rule") {
    return withTitlePeople(approveShort(context, sourcePeople, "short_up_to_3min"), input.title, people);
  }
  return decision;
}

type Hit = {
  status: string;
  reason: string;
  showId: number;
  categoryId?: number | null;
  personIds: number[];
  unknownGuests: string[];
};

function decideShowEpisode(input: {
  title?: string | null;
  sourceShowId?: number | null;
  sourcePeople: number[];
  context: IngestContext;
  onlyShortForm: boolean;
}): Decision {
  const peopleIndex = indexPeople(input.context.people);
  const patternsByShow = new Map(input.context.patterns.map((pattern) => [pattern.showId, pattern]));
  const candidates =
    input.sourceShowId != null ? input.context.shows.filter((show) => show.showId === input.sourceShowId) : [...input.context.shows];
  const hits: Hit[] = [];
  for (const show of candidates) {
    if (input.onlyShortForm && !input.context.shortFormShowIds.has(show.showId)) continue;
    const hit = evaluateShow(input.title, show, patternsByShow.get(show.showId), peopleIndex, input.context.people);
    if (hit) hits.push(hit);
  }
  if (!hits.length) {
    return emptyDecision("pending", input.sourceShowId != null ? "pending_show_source_unmatched" : "pending_no_rule");
  }
  if (hits.length > 1) return emptyDecision("pending", "pending_ambiguous_show");
  const hit = hits[0]!;
  if (hit.status !== "approved") return emptyDecision("pending", hit.reason, { showId: hit.showId });
  const personIds = new Set([...hit.personIds, ...input.sourcePeople, ...(input.context.showDefaultPeople[hit.showId] ?? [])]);
  return emptyDecision("approved", hit.reason, {
    categoryId: hit.categoryId,
    showId: hit.showId,
    personIds: cleanIds(personIds),
    unknownGuests: hit.unknownGuests,
  });
}

function evaluateShow(
  title: string | null | undefined,
  show: ShowRef,
  pattern: ShowPattern | undefined,
  peopleIndex: Map<string, number[]>,
  people: PersonRef[],
): Hit | null {
  const tokens = skeletonTokens(title);
  const name = showNameTokens(show.name);
  if (pattern?.kind === "episode") {
    const hit = evalEpisode(tokens, pattern, peopleIndex, title ?? "", people);
    if (hit) return hit;
  } else if (pattern?.kind === "name_plus") {
    const hit = evalNamePlus(tokens, pattern, peopleIndex);
    if (hit) return hit;
  }
  if (name.length && tokens.join(" ") === name.join(" ") && fold(show.name).length >= MIN_SHOW_NAME_CHARS) {
    if (show.categoryId == null) return { status: "pending", reason: "pending_category_unresolved", showId: show.showId, personIds: [], unknownGuests: [] };
    return { status: "approved", reason: "show_name_exact", showId: show.showId, categoryId: show.categoryId, personIds: mentionedPeople(tokens, people), unknownGuests: [] };
  }
  return matchShowNameTail(tokens, show, people);
}

/** "Midas Show #5" is the tail of "Daniel Midas SHOW" plus an episode number. There is no title-alias column. */
function matchShowNameTail(tokens: string[], show: ShowRef, people: PersonRef[]): Hit | null {
  const name = showNameTokens(show.name);
  if (name.join("").length < MIN_SHOW_NAME_CHARS || name.length < 3) return null;
  const tail = name.slice(1);
  if (tail.length < 2 || tail.join("").length < MIN_SHOW_NAME_CHARS) return null;
  for (let index = 0; index < tokens.length; index += 1) {
    if (!isEpisodeSlot(tokens[index]!)) continue;
    const start = index - tail.length;
    if (start < 0 || tokens.slice(start, index).join(" ") !== tail.join(" ")) continue;
    if (show.categoryId == null) {
      return { status: "pending", reason: "pending_category_unresolved", showId: show.showId, personIds: [], unknownGuests: [] };
    }
    return {
      status: "approved",
      reason: "show_name_tail",
      showId: show.showId,
      categoryId: show.categoryId,
      personIds: mentionedPeople(tokens, people),
      unknownGuests: [],
    };
  }
  return null;
}

function evalEpisode(
  tokens: string[],
  pattern: ShowPattern,
  peopleIndex: Map<string, number[]>,
  rawTitle: string,
  people: PersonRef[],
): Hit | null {
  const prefix = pattern.prefix;
  const suffix = pattern.suffix;
  if (prefix.length && tokens.slice(0, prefix.length).join(" ") !== prefix.join(" ")) return null;
  let bodyAt = prefix.length;
  if (pattern.episodeSlot) {
    if (bodyAt >= tokens.length || !isEpisodeSlot(tokens[bodyAt]!)) return null;
    bodyAt += 1;
  }
  if (suffix.length && (tokens.length < suffix.length || tokens.slice(-suffix.length).join(" ") !== suffix.join(" "))) return null;
  if (suffix.length && bodyAt + suffix.length > tokens.length) return null;
  if (!prefix.length && !suffix.length && !pattern.episodeSlot) return null;
  const end = suffix.length ? tokens.length - suffix.length : tokens.length;
  const middle = tokens.slice(bodyAt, end);
  if (blocklisted(middle)) return { status: "pending", reason: "pending_special_or_kulisy", showId: pattern.showId, personIds: [], unknownGuests: [] };
  const [guestIds, unknownGuests] = guestIdsFor(prefix, middle, peopleIndex, rawTitle, people);
  const mentioned = mentionedPeople(middle, people);
  if (pattern.requireExactMiddle && middle.length) {
    return { status: "pending", reason: "pending_not_plain_episode", showId: pattern.showId, personIds: [], unknownGuests: [] };
  }
  if (pattern.categoryId == null) return { status: "pending", reason: "pending_category_unresolved", showId: pattern.showId, personIds: [], unknownGuests: [] };
  return {
    status: "approved",
    reason: "show_pattern",
    showId: pattern.showId,
    categoryId: pattern.categoryId,
    personIds: cleanIds(new Set([...pattern.consistentPersonIds, ...guestIds, ...mentioned])),
    unknownGuests,
  };
}

function evalNamePlus(tokens: string[], pattern: ShowPattern, peopleIndex: Map<string, number[]>): Hit | null {
  const name = pattern.showNameTokens;
  if (!name.length || tokens.slice(0, name.length).join(" ") !== name.join(" ")) return null;
  if (tokens.join(" ") === name.join(" ")) return null;
  const middle = tokens.slice(name.length);
  if (blocklisted(middle)) return { status: "pending", reason: "pending_special_or_kulisy", showId: pattern.showId, personIds: [], unknownGuests: [] };
  const covered = coverAll(middle, peopleIndex);
  if (!covered) return { status: "pending", reason: "pending_not_plain_episode", showId: pattern.showId, personIds: [], unknownGuests: [] };
  if (pattern.categoryId == null) return { status: "pending", reason: "pending_category_unresolved", showId: pattern.showId, personIds: [], unknownGuests: [] };
  return {
    status: "approved",
    reason: "show_pattern",
    showId: pattern.showId,
    categoryId: pattern.categoryId,
    personIds: cleanIds(new Set([...pattern.consistentPersonIds, ...covered])),
    unknownGuests: [],
  };
}

function isEpisodeSlot(token: string): boolean {
  return token === "#" || /^s#+e#+$/.test(token);
}

function learnEpisodePattern(show: ShowRef, anchors: EpisodeExample[]): ShowPattern | null {
  if (anchors.length < MIN_PATTERN_SUPPORT) return null;
  const name = showNameTokens(show.name);
  if (name.join("").length < MIN_SHOW_NAME_CHARS) return null;
  const tokenLists = anchors.map((episode) => skeletonTokens(episode.title));
  let prefix = commonEdge(tokenLists, false);
  if (name.length && prefix.slice(0, name.length).join(" ") !== name.join(" ")) prefix = [];
  const bases: [EpisodeExample, string[]][] = [];
  anchors.forEach((episode, index) => {
    const tokens = tokenLists[index]!;
    if (prefix.length && tokens.slice(0, prefix.length).join(" ") !== prefix.join(" ")) return;
    bases.push([episode, tokens]);
  });
  if (bases.length < MIN_PATTERN_SUPPORT) return null;
  const literal = episodePatternFromBases(show, name, prefix, bases, false);
  // A common prefix that continues past the episode number freezes one guest
  // order ("Z KARTKI # Michał Leja i") and rejects the same show when the
  // guest is named first. Keep the show name and let "#" be the slot.
  const slotted = nameFollowedBySlot(prefix, name)
    ? episodePatternFromBases(
        show,
        name,
        name,
        basesForPrefix(anchors, tokenLists, name),
        true,
      )
    : null;
  if (slotted && prefix.length > name.length + 1) return slotted;
  if (literal) return literal;
  if (slotted) return slotted;
  if (prefix.join(" ") === name.join(" ")) return episodePatternFromBases(show, name, prefix, bases, true);
  return null;
}

function basesForPrefix(anchors: EpisodeExample[], tokenLists: string[][], prefix: string[]): [EpisodeExample, string[]][] {
  const bases: [EpisodeExample, string[]][] = [];
  anchors.forEach((episode, index) => {
    const tokens = tokenLists[index]!;
    if (prefix.length && tokens.slice(0, prefix.length).join(" ") !== prefix.join(" ")) return;
    bases.push([episode, tokens]);
  });
  return bases;
}

function nameFollowedBySlot(prefix: string[], name: string[]): boolean {
  if (!name.length || prefix.slice(0, name.length).join(" ") !== name.join(" ")) return false;
  const next = prefix[name.length];
  return next != null && isEpisodeSlot(next);
}

function episodePatternFromBases(
  show: ShowRef,
  name: string[],
  prefix: string[],
  bases: [EpisodeExample, string[]][],
  consumeSlot: boolean,
): ShowPattern | null {
  const usable: [EpisodeExample, string[], string[]][] = [];
  for (const [episode, tokens] of bases) {
    let body = tokens.slice(prefix.length);
    if (consumeSlot) {
      if (!body.length || !isEpisodeSlot(body[0]!)) continue;
      body = body.slice(1);
    }
    usable.push([episode, tokens, body]);
  }
  if (consumeSlot && (usable.length < MIN_PATTERN_SUPPORT || usable.length / bases.length < PATTERN_SHARE)) return null;
  const suffix = commonEdge(usable.map((item) => item[2]), true);
  const matched: [EpisodeExample, string[]][] = [];
  for (const [episode, tokens, body] of usable) {
    if (suffix.length && (body.length < suffix.length || body.slice(-suffix.length).join(" ") !== suffix.join(" "))) continue;
    matched.push([episode, tokens]);
  }
  if (matched.length < MIN_PATTERN_SUPPORT) return null;
  if (!patternAnchored(prefix, suffix, name)) return null;
  if (!consumeSlot && !hasEpisodeMarker([...prefix, ...suffix], name.length)) return null;
  const middleOf = (tokens: string[]) => {
    const start = prefix.length + (consumeSlot ? 1 : 0);
    const end = suffix.length ? tokens.length - suffix.length : tokens.length;
    return tokens.slice(start, end);
  };
  const empty = matched.filter(([, tokens]) => middleOf(tokens).length === 0);
  const requireExact = empty.length >= MIN_PATTERN_SUPPORT && empty.length / matched.length >= EXACT_MIDDLE_SHARE;
  const supportRows = requireExact ? empty : matched;
  const examples = supportRows.map(([episode]) => episode);
  return {
    showId: show.showId,
    categoryId: resolveCategory(show, examples),
    kind: "episode",
    prefix,
    suffix,
    requireExactMiddle: requireExact,
    showNameTokens: name,
    consistentPersonIds: consistentPeople(examples),
    support: examples.length,
    episodeSlot: consumeSlot,
  };
}

function learnNamePlusPattern(show: ShowRef, anchors: EpisodeExample[], peopleIndex: Map<string, number[]>): ShowPattern | null {
  const name = showNameTokens(show.name);
  if (name.join("").length < MIN_SHOW_NAME_CHARS || anchors.length < MIN_PATTERN_SUPPORT) return null;
  const starting: [EpisodeExample, string[]][] = [];
  for (const episode of anchors) {
    const tokens = skeletonTokens(episode.title);
    if (tokens.slice(0, name.length).join(" ") === name.join(" ")) starting.push([episode, tokens]);
  }
  if (starting.length < MIN_PATTERN_SUPPORT) return null;
  const peopleShaped: EpisodeExample[] = [];
  for (const [episode, tokens] of starting) {
    const middle = tokens.slice(name.length);
    if (!middle.length || blocklisted(middle) || hasEpisodeMarker(middle, 0)) continue;
    if (!coverAll(middle, peopleIndex)) continue;
    peopleShaped.push(episode);
  }
  if (peopleShaped.length < MIN_PATTERN_SUPPORT || peopleShaped.length / starting.length < PATTERN_SHARE) return null;
  return {
    showId: show.showId,
    categoryId: resolveCategory(show, peopleShaped),
    kind: "name_plus",
    prefix: name,
    suffix: [],
    requireExactMiddle: false,
    showNameTokens: name,
    consistentPersonIds: consistentPeople(peopleShaped),
    support: peopleShaped.length,
    episodeSlot: false,
  };
}

function recentAnchors(show: ShowRef, episodes: EpisodeExample[]): EpisodeExample[] {
  return episodes
    .filter((episode) => episode.title && isAnchor(episode.title, show))
    .sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""))
    .slice(0, RECENT_EPISODES);
}

function isAnchor(title: string, show: ShowRef): boolean {
  const tokens = skeletonTokens(title);
  const name = showNameTokens(show.name);
  if (name.length && containsSeq(tokens, name)) return true;
  if (!name.length) return false;
  const first = name[0]!;
  return first.length >= 6 && !GENERIC_TOKENS.has(first) && tokens.includes(first);
}

function patternAnchored(prefix: string[], suffix: string[], name: string[]): boolean {
  if (name.length && prefix.slice(0, name.length).join(" ") === name.join(" ")) return true;
  if (name.length && containsSeq(suffix, name)) return true;
  if (!name.length) return false;
  const first = name[0]!;
  return first.length >= 6 && !GENERIC_TOKENS.has(first) && suffix.includes(first);
}

function hasEpisodeMarker(tokens: string[], showNameLen: number): boolean {
  return tokens.some((token, index) => {
    if (/^s#+e#+$/.test(token)) return true;
    if (EPISODE_WORDS.has(token)) return (tokens[index + 1] ?? "").includes("#");
    if (token === "#" && index === showNameLen) return true;
    if (token === "#" && index > 0 && EPISODE_WORDS.has(tokens[index - 1]!)) return true;
    return false;
  });
}

function commonEdge(tokenLists: string[][], fromEnd: boolean): string[] {
  const usable = tokenLists.filter((tokens) => tokens != null);
  if (usable.length < MIN_PATTERN_SUPPORT) return [];
  let best: string[] = [];
  const longest = Math.max(0, ...usable.map((tokens) => tokens.length));
  for (let length = 1; length <= longest; length += 1) {
    const counts = new Map<string, { edge: string[]; count: number }>();
    for (const tokens of usable) {
      if (tokens.length < length) continue;
      const edge = fromEnd ? tokens.slice(-length) : tokens.slice(0, length);
      const key = edge.join("\0");
      const current = counts.get(key) ?? { edge, count: 0 };
      current.count += 1;
      counts.set(key, current);
    }
    if (!counts.size) break;
    const top = [...counts.values()].sort((a, b) => b.count - a.count)[0]!;
    if (top.count >= MIN_PATTERN_SUPPORT && top.count / usable.length >= PATTERN_SHARE) {
      best = top.edge;
      continue;
    }
    break;
  }
  return best;
}

function containsSeq(tokens: string[], phrase: string[]): boolean {
  if (!phrase.length) return false;
  const width = phrase.length;
  for (let index = 0; index <= tokens.length - width; index += 1) {
    if (tokens.slice(index, index + width).join(" ") === phrase.join(" ")) return true;
  }
  return false;
}

function blocklisted(tokens: string[]): boolean {
  return tokens.length > 0 && BLOCK_RE.test(tokens.join(" "));
}

function resolveCategory(show: ShowRef, examples: EpisodeExample[]): number | null {
  if (!examples.length) return show.categoryId;
  if (show.categoryId != null) {
    const agreed = examples.filter((episode) => episode.categoryId === show.categoryId).length;
    return agreed / examples.length >= CATEGORY_AGREEMENT ? show.categoryId : null;
  }
  const counts = new Map<number, number>();
  for (const episode of examples) {
    if (episode.categoryId == null) continue;
    counts.set(episode.categoryId, (counts.get(episode.categoryId) ?? 0) + 1);
  }
  if (!counts.size) return null;
  const [top, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!;
  return count / examples.length >= 0.9 ? top : null;
}

function consistentPeople(examples: EpisodeExample[]): number[] {
  if (examples.length < MIN_PATTERN_SUPPORT) return [];
  const counts = new Map<number, number>();
  for (const episode of examples) {
    for (const personId of new Set(episode.personIds)) counts.set(personId, (counts.get(personId) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, count]) => count >= MIN_PATTERN_SUPPORT && count / examples.length >= PERSON_SHARE)
    .map(([personId]) => personId)
    .sort((a, b) => a - b);
}

function indexPeople(people: PersonRef[]): Map<string, number[]> {
  const index = new Map<string, number[]>();
  for (const person of people) {
    const tokens = skeletonTokens(person.name);
    if (!tokens.length) continue;
    const key = tokens.join("\0");
    const bucket = index.get(key) ?? [];
    bucket.push(person.personId);
    index.set(key, bucket);
  }
  return index;
}

function longestPerson(tokens: string[], start: number, index: Map<string, number[]>): [number, number] | "ambiguous" | null {
  let best: [number, number | "ambiguous"] | null = null;
  for (const [key, personIds] of index) {
    const phrase = key.split("\0");
    if (tokens.slice(start, start + phrase.length).join(" ") !== phrase.join(" ")) continue;
    if (!best || phrase.length > best[0]) best = [phrase.length, personIds.length === 1 ? personIds[0]! : "ambiguous"];
  }
  if (!best) return null;
  if (best[1] === "ambiguous") return "ambiguous";
  return [best[1], best[0]];
}

function coverAll(tokens: string[], index: Map<string, number[]>): number[] | null {
  if (!tokens.length) return null;
  const found: number[] = [];
  let at = 0;
  while (at < tokens.length) {
    if (BETWEEN_NAMES.has(tokens[at]!) || GUEST_BOUNDARY.has(tokens[at]!)) {
      at += 1;
      continue;
    }
    const match = longestPerson(tokens, at, index);
    if (!match || match === "ambiguous") return null;
    found.push(match[0]);
    at += match[1];
  }
  return found.length ? found : null;
}

function guestIdsFor(
  prefix: string[],
  middle: string[],
  index: Map<string, number[]>,
  rawTitle: string,
  people: PersonRef[],
): [number[], string[]] {
  if (!middle.length) return [[], []];
  if ((rawTitle || "").includes(",")) return commaGuests(rawTitle, middle, index, people);
  if (prefix.length && GUEST_BOUNDARY.has(prefix[prefix.length - 1]!)) {
    const covered = coverAll(middle, index);
    if (covered) return [covered, []];
    return oneUnknownGuest(rawTitle, middle, index, people);
  }
  const markerAt = middle.findIndex((token) => GUEST_BOUNDARY.has(token));
  if (markerAt < 0) return [[], []];
  const found = walkKnownGuests(middle.slice(markerAt + 1), index);
  if (found) return [found, []];
  return oneUnknownGuest(rawTitle, middle.slice(markerAt + 1), index, people);
}

function walkKnownGuests(tokens: string[], index: Map<string, number[]>): number[] | null {
  if (!tokens.length) return null;
  const found: number[] = [];
  let at = 0;
  while (at < tokens.length) {
    if (BETWEEN_NAMES.has(tokens[at]!)) {
      if (!found.length) return null;
      at += 1;
      if (at >= tokens.length) return null;
      const match = longestPerson(tokens, at, index);
      if (!match || match === "ambiguous") return null;
      found.push(match[0]);
      at += match[1];
      continue;
    }
    const match = longestPerson(tokens, at, index);
    if (!match || match === "ambiguous") {
      if (!found.length) return null;
      break;
    }
    found.push(match[0]);
    at += match[1];
  }
  return found.length ? found : null;
}

function commaGuests(rawTitle: string, middle: string[], index: Map<string, number[]>, people: PersonRef[]): [number[], string[]] {
  const known: number[] = [];
  const unknown: string[] = [];
  const remaining = [...middle];
  const parts = (rawTitle || "").split(",").map((part) => part.trim()).filter(Boolean);
  parts.forEach((part, partIndex) => {
    let tokens = skeletonTokens(part);
    while (tokens.length && remaining.length && tokens[0] !== remaining[0]) tokens = tokens.slice(1);
    if (!tokens.length || !remaining.length || tokens[0] !== remaining[0]) return;
    const chunk: string[] = [];
    while (tokens.length && remaining.length && tokens[0] === remaining[0]) {
      chunk.push(remaining.shift()!);
      tokens = tokens.slice(1);
    }
    const guestTokens = chunk.filter((token) => token !== "rewanz");
    const personId = matchOneGuest(guestTokens, index, people);
    if (personId != null) {
      known.push(personId);
      return;
    }
    const label = guestLabel(part, partIndex === 0);
    if (label) unknown.push(label);
  });
  return [known, unknown];
}

function oneUnknownGuest(rawTitle: string, tokens: string[], index: Map<string, number[]>, people: PersonRef[]): [number[], string[]] {
  const label = guestPhraseLabel(rawTitle) || guestLabel(tokens.join(" "), false);
  if (!label) return [[], []];
  const personId = matchOneGuest(skeletonTokens(label), index, people);
  if (personId != null) return [[personId], []];
  return [[], [label]];
}

function guestLabel(part: string, first: boolean): string {
  let text = (part || "").trim();
  if (first && text.includes(" - ")) text = text.split(" - ").pop()?.trim() ?? text;
  text = text.split(/\s+-\s+/)[0] ?? text;
  text = text.split(/\s+\|\s+/)[0] ?? text;
  return text.replace(/^[\s\-"]+|[\s\-"]+$/g, "").replace(/^'+|'+$/g, "");
}

function guestPhraseLabel(rawTitle: string): string {
  const patterns = [
    /(?:gość|goście|gosc|guest|guests|ft\.?|feat\.?|featuring)\s*[:\-]?\s*([^|]+)/i,
    /(?:^|[\s|])x\s+([^|]+)$/i,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(rawTitle || "");
    if (match?.[1]) {
      const label = guestLabel(match[1], false);
      if (label) return label;
    }
  }
  return "";
}

function matchOneGuest(tokens: string[], index: Map<string, number[]>, people: PersonRef[]): number | null {
  if (!tokens.length) return null;
  const found = longestPerson(tokens, 0, index);
  if (found && found !== "ambiguous" && found[1] === tokens.length) return found[0];
  if (tokens.length === 1) return uniqueSurname(tokens[0]!, people);
  return null;
}

function uniqueSurname(token: string, people: PersonRef[]): number | null {
  if (token.length < 3) return null;
  const hits: number[] = [];
  for (const person of people) {
    const parts = skeletonTokens(person.name);
    if (parts.length >= 2 && parts[parts.length - 1] === token && !hits.includes(person.personId)) hits.push(person.personId);
  }
  return hits.length === 1 ? hits[0]! : null;
}
