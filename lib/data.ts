import { unstable_cache } from "next/cache";
import { cache } from "react";
import { CATALOG_CACHE_TAG, PUBLIC_REVALIDATE_SECONDS, SCHEDULE_REVALIDATE_SECONDS, SEARCH_REVALIDATE_SECONDS } from "@/lib/cache-policy";
import {
  cityPerformerLinks,
  eventFacets,
  eventPeople,
  type CityPerformerLink,
  FAVORITE_UPCOMING_SCAN_LIMIT,
  favoritePersonSlugs,
  peopleFromEventRow,
  PROFILE_TOUR_COUNT_CAP,
  hasActiveTrasyFilters,
  LISTED_EVENT_STATUSES,
  mergeTourEvents,
  occurrenceKey,
  pageMergedEvents,
  pickFavoriteUpcomingEvents,
  toTourEvent,
  upcomingBounds,
  type EventFacetSource,
  type EventFacets,
  type EventRow,
  type FavoriteUpcomingEvent,
  type TourEvent,
  type TrasyFilters,
} from "@/lib/events";
import {
  HOME_NOWE_SHORTS_CATEGORY_ID,
  HOME_NOWE_SHORTS_URL_MATCH,
} from "@/lib/home-nowe";
import { SEARCH_RESULT_LIMIT, dedupeSearchItems } from "@/lib/search";
import {
  SPECJALE_SEARCH_SLUG,
  SPECJALE_TAG_SLUG,
  buildSearchFacets,
  type SearchFacet,
} from "@/lib/search-filters";
import {
  emptyPersonImage,
  isMissingPeopleImageColumn,
  PERSON_PROFILE_CACHE_TAG,
  personImageFromUnknown,
  type PersonImageRow,
} from "@/lib/person-portrait";
import { canonicalPersonSlugs } from "@/lib/slug-alias-lookup";
import { supabase } from "@/lib/supabase";
import { HOME_FEATURED_LIMIT } from "@/lib/featured";
import { PUBLIC_LISTING_PAGE_SIZE } from "@/lib/category-browse";
import { mergeShowEpisodes, pageShowEpisodes, showSlugsWithEpisodes } from "@/lib/show-episodes";
import { collapseBy } from "@/lib/program-parts";
import { normalizeHomeCity } from "@/lib/home-city";
import { EXCLUDED_SPECIAL_ITEM_ID, isPublicContentSlug } from "@/lib/slugify";
import { paidExternalUrl } from "@/lib/youtube";
import { UPCOMING_DATES_FETCH_LIMIT } from "@/lib/upcoming-dates";

export type Item = {
  id: number;
  title: string;
  url: string;
  thumbnail_url: string | null;
  published_at: string | null;
  source_id: number;
  show_id: number | null;
  category_id: number | null;
  episode_group_id: string | null;
  duration_seconds: number | null;
  is_paid: boolean;
  /** Public `/specjale/{slug}`. Null on shorts, clips, and unpublished specials. */
  slug: string | null;
  // pola pochodne (wypełniane w hydratacji)
  showName: string | null;
  showSlug: string | null;
  categoryName: string | null;
  categorySlug: string | null;
  people: { name: string; slug: string }[];
  tags: { name: string; slug: string; tag_type: string }[];
};

export type Person = {
  id: number;
  name: string;
  slug: string;
  bio: string | null;
  photo_url: string | null;
  role: string | null;
};

export type ProfilePerson = Person & PersonImageRow;

export type Show = {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  photo_url: string | null;
  category_id: number | null;
  category_name: string | null;
  category_slug: string | null;
  youtube_channel_url: string | null;
  spotify_show_url: string | null;
  apple_podcasts_url: string | null;
  website_url: string | null;
};

export type Category = {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  display_order: number;
};

const HYDRATE_CHUNK = 200;

async function rowsIn<T>(
  ids: number[],
  load: (chunk: number[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  if (ids.length === 0) return [];
  const chunks: number[][] = [];
  for (let index = 0; index < ids.length; index += HYDRATE_CHUNK) {
    chunks.push(ids.slice(index, index + HYDRATE_CHUNK));
  }
  const batches = await Promise.all(chunks.map(async (chunk) => {
    const { data, error } = await load(chunk);
    if (error) {
      console.error("Blad hydratacji:", error.message);
      return [] as T[];
    }
    return data ?? [];
  }));
  return batches.flat();
}

// =================================================================
// HELPER: hydratacja item (dodanie show, kategorii, person tagów)
// =================================================================
async function hydrateItems(rawItems: {
  id: number;
  title: string;
  url: string;
  thumbnail_url: string | null;
  published_at: string | null;
  source_id: number;
  show_id: number | null;
  category_id: number | null;
  episode_group_id: string | null;
  duration_seconds: number | null;
  is_paid: boolean;
  slug?: string | null;
}[]): Promise<Item[]> {
  if (rawItems.length === 0) return [];

  const itemIds = rawItems.map((i) => i.id);
  const showIds = Array.from(new Set(rawItems.map((i) => i.show_id).filter((id): id is number => id !== null)));
  const categoryIds = Array.from(new Set(rawItems.map((i) => i.category_id).filter((id): id is number => id !== null)));

  const [shows, categories, contentTags, nonPersonTagsData] = await Promise.all([
    rowsIn(showIds, (chunk) => supabase.from("shows").select("id, name, slug").in("id", chunk)),
    rowsIn(categoryIds, (chunk) => supabase.from("categories").select("id, name, slug").in("id", chunk)),
    rowsIn(itemIds, (chunk) => supabase
      .from("content_tags")
      .select("content_item_id, tag_id, tags!inner(id, person_id, tag_type)")
      .in("content_item_id", chunk)
      .eq("tags.tag_type", "person")),
    rowsIn(itemIds, (chunk) => supabase
      .from("content_tags")
      .select("content_item_id, tags!inner(id, name, slug, tag_type)")
      .in("content_item_id", chunk)
      .neq("tags.tag_type", "person")),
  ]);

  // Pobierz person z tagów
type CtRow = {
    content_item_id: number;
    tag_id: number;
    tags: { id: number; person_id: number | null; tag_type: string }[] | { id: number; person_id: number | null; tag_type: string } | null;
  };

type NpCtRow = {
    content_item_id: number;
    tags: { id: number; name: string; slug: string; tag_type: string }[] | { id: number; name: string; slug: string; tag_type: string } | null;
  };

  const personIds = Array.from(new Set(
    (contentTags as CtRow[] | null || [])
      .flatMap((ct) => {
        const t = ct.tags;
        if (!t) return [];
        const arr = Array.isArray(t) ? t : [t];
        return arr.map((tag) => tag.person_id).filter((id): id is number => id !== null);
      })
  ));

  const people = await rowsIn(personIds, (chunk) => supabase.from("people").select("id, name, slug").in("id", chunk));

  // Mapy do szybkiego lookupu
  const showsMap = new Map((shows || []).map((s) => [s.id, s]));
  const categoriesMap = new Map((categories || []).map((c) => [c.id, c]));
  const peopleMap = new Map(people.map((p) => [p.id, p]));

// Map: item_id -> lista person
  const itemPeopleMap = new Map<number, { name: string; slug: string }[]>();
  for (const ct of (contentTags as CtRow[] | null) || []) {
    const t = ct.tags;
    if (!t) continue;
    const arr = Array.isArray(t) ? t : [t];
    for (const tag of arr) {
      if (tag.person_id === null) continue;
      const person = peopleMap.get(tag.person_id);
      if (!person) continue;
      if (!itemPeopleMap.has(ct.content_item_id)) {
        itemPeopleMap.set(ct.content_item_id, []);
      }
      itemPeopleMap.get(ct.content_item_id)!.push({ name: person.name, slug: person.slug });
    }
  }

  // Map: item_id -> lista non-person tagów
  const itemTagsMap = new Map<number, { name: string; slug: string; tag_type: string }[]>();
  for (const ct of (nonPersonTagsData as NpCtRow[] | null) || []) {
    const t = ct.tags;
    if (!t) continue;
    const arr = Array.isArray(t) ? t : [t];
    for (const tag of arr) {
      if (!itemTagsMap.has(ct.content_item_id)) {
        itemTagsMap.set(ct.content_item_id, []);
      }
      itemTagsMap.get(ct.content_item_id)!.push({ name: tag.name, slug: tag.slug, tag_type: tag.tag_type });
    }
  }

  return rawItems.map((item) => {
    const show = item.show_id ? showsMap.get(item.show_id) : null;
    const category = item.category_id ? categoriesMap.get(item.category_id) : null;
    return {
      ...item,
      is_paid: item.is_paid === true,
      slug: item.slug?.trim() || null,
      showName: show?.name || null,
      showSlug: show?.slug || null,
      categoryName: category?.name || null,
      categorySlug: category?.slug || null,
      people: itemPeopleMap.get(item.id) || [],
      tags: itemTagsMap.get(item.id) || [],
    };
  });
}

// =================================================================
// QUERY: wszystkie zatwierdzone wpisy
// =================================================================
export async function getAllApprovedItems(limit = 100): Promise<Item[]> {
  const { data, error } = await supabase
    .from("content_items")
    .select("id, title, url, thumbnail_url, published_at, source_id, show_id, category_id, episode_group_id, duration_seconds, is_paid, slug")
    .eq("status", "approved")
    .is("merged_into_id", null)
    .order("published_at", { ascending: false })
    .limit(limit);

  if (error || !data) {
    console.error("Blad pobierania:", error);
    return [];
  }

  return hydrateItems(data);
}

export async function getApprovedItemsByIds(ids: number[]): Promise<Item[]> {
  const unique: number[] = [];
  const seen = new Set<number>();
  for (const id of ids) {
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
    if (unique.length >= 60) break;
  }
  if (unique.length === 0) return [];

  const { data, error } = await supabase
    .from("content_items")
    .select("id, title, url, thumbnail_url, published_at, source_id, show_id, category_id, episode_group_id, duration_seconds, is_paid, slug")
    .in("id", unique)
    .eq("status", "approved")
    .is("merged_into_id", null);

  if (error || !data) return [];
  const items = await hydrateItems(data);
  const order = new Map(unique.map((id, index) => [id, index]));
  return items.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

// =================================================================
// QUERY: zatwierdzone wpisy w danej kategorii
// =================================================================
// Limit dotyczy jednej strony listy. Filtry osoby i tagu idą przez getCategoryBrowse,
// bo obcięcie do pierwszych N wpisów gubi starsze pozycje tej osoby (w tym speciale).
export async function getItemsByCategorySlug(slug: string, limit = 100): Promise<Item[]> {
  const { data: cat } = await supabase
    .from("categories")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();

  if (!cat) return [];

  const { data, error } = await supabase
    .from("content_items")
    .select("id, title, url, thumbnail_url, published_at, source_id, show_id, category_id, episode_group_id, duration_seconds, is_paid, slug")
    .eq("status", "approved")
    .eq("category_id", cat.id)
    .is("merged_into_id", null)
    .order("published_at", { ascending: false })
    .limit(limit);

  if (error || !data) return [];
  return hydrateItems(data);
}

// =================================================================
// QUERY: zatwierdzone wpisy danego show
// =================================================================
export async function getItemsByShowSlug(slug: string, limit = 100): Promise<Item[]> {
  const { data: show } = await supabase
    .from("shows")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();

  if (!show) return [];

  // Znajdź source_ids powiązane z tym show i kategorię shorts do wykluczenia
  const [sourcesRes, shortsCatRes] = await Promise.all([
    supabase.from("sources").select("id").eq("show_id", show.id),
    supabase.from("categories").select("id").eq("slug", "shorts").maybeSingle(),
  ]);

  const sourceIds = (sourcesRes.data || []).map((s) => s.id);
  const shortsCatId = shortsCatRes.data?.id;

  const cols = "id, title, url, thumbnail_url, published_at, source_id, show_id, category_id, episode_group_id, duration_seconds, is_paid, slug";

  // Zapytanie 1: items z show_id ustawionym bezpośrednio
  let q1 = supabase
    .from("content_items")
    .select(cols)
    .eq("status", "approved")
    .eq("show_id", show.id)
    .neq("content_type", "short")
    .is("merged_into_id", null)
    .order("published_at", { ascending: false })
    .limit(limit);
  if (shortsCatId) q1 = q1.neq("category_id", shortsCatId);
  const { data: byShowId } = await q1;

  // Zapytanie 2: items z sourców przypisanych do tego show
  let q2Base = supabase
    .from("content_items")
    .select(cols)
    .eq("status", "approved")
    .neq("content_type", "short")
    .is("merged_into_id", null)
    .order("published_at", { ascending: false })
    .limit(limit);
  if (shortsCatId) q2Base = q2Base.neq("category_id", shortsCatId);

  const { data: bySourceId } = sourceIds.length > 0
    ? await q2Base.in("source_id", sourceIds)
    : { data: [] };

  // Merge z deduplicacją po id, sortowanie po dacie
  const seen = new Set<number>();
  const merged: NonNullable<typeof byShowId> = [];
  for (const item of [...(byShowId || []), ...(bySourceId || [])]) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }
  merged.sort((a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? ""));

  return hydrateItems(merged.slice(0, limit));
}

const PROFILE_REVALIDATE_SECONDS = PUBLIC_REVALIDATE_SECONDS;

type Embedded<T> = T | T[] | null | undefined;

function oneEmbedded<T>(value: Embedded<T>): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

function manyEmbedded<T>(value: Embedded<T>): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

const PERSON_ITEM_SELECT = [
  "content_items!inner(",
  "id, title, url, thumbnail_url, published_at, source_id, show_id, category_id, episode_group_id, duration_seconds, is_paid, slug,",
  "shows(name, slug),",
  "categories(name, slug),",
  "content_tags(tags(name, slug, tag_type, person_id, people(name, slug)))",
  ")",
].join(" ");

type PersonItemTag = {
  name?: string;
  slug?: string;
  tag_type?: string;
  person_id?: number | null;
  people?: { name?: string; slug?: string } | { name?: string; slug?: string }[] | null;
};

type PersonItemRow = {
  id: number;
  title: string;
  url: string;
  thumbnail_url: string | null;
  published_at: string | null;
  source_id: number;
  show_id: number | null;
  category_id: number | null;
  episode_group_id: string | null;
  duration_seconds: number | null;
  is_paid: boolean | null;
  slug?: string | null;
  shows?: { name?: string; slug?: string } | { name?: string; slug?: string }[] | null;
  categories?: { name?: string; slug?: string } | { name?: string; slug?: string }[] | null;
  content_tags?: { tags?: PersonItemTag | PersonItemTag[] | null }[] | null;
};

function itemFromPersonRow(row: PersonItemRow): Item | null {
  if (!row || typeof row.id !== "number" || !row.title || !row.url) return null;
  const show = oneEmbedded(row.shows);
  const category = oneEmbedded(row.categories);
  const people: { name: string; slug: string }[] = [];
  const tags: { name: string; slug: string; tag_type: string }[] = [];
  const seenPeople = new Set<string>();
  for (const link of row.content_tags ?? []) {
    for (const tag of manyEmbedded(link.tags)) {
      if (tag.tag_type === "person") {
        const person = oneEmbedded(tag.people);
        if (!person?.name || !person.slug || seenPeople.has(person.slug)) continue;
        seenPeople.add(person.slug);
        people.push({ name: person.name, slug: person.slug });
        continue;
      }
      if (tag.name && tag.slug && tag.tag_type) {
        tags.push({ name: tag.name, slug: tag.slug, tag_type: tag.tag_type });
      }
    }
  }
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    thumbnail_url: row.thumbnail_url,
    published_at: row.published_at,
    source_id: row.source_id,
    show_id: row.show_id,
    category_id: row.category_id,
    episode_group_id: row.episode_group_id,
    duration_seconds: row.duration_seconds,
    is_paid: row.is_paid === true,
    slug: row.slug?.trim() || null,
    showName: show?.name || null,
    showSlug: show?.slug || null,
    categoryName: category?.name || null,
    categorySlug: category?.slug || null,
    people,
    tags,
  };
}

async function loadItemsByPersonSlug(slug: string, limit: number): Promise<Item[]> {
  const { data, error } = await supabase
    .from("content_tags")
    .select(`${PERSON_ITEM_SELECT}, tags!inner(slug)`)
    .eq("tags.slug", slug)
    .eq("tags.tag_type", "person")
    .eq("content_items.status", "approved")
    .is("content_items.merged_into_id", null)
    .limit(limit);

  if (error || !data) {
    if (error) console.error("Blad pobierania profilu:", error.message);
    return [];
  }

  const items: Item[] = [];
  const seen = new Set<number>();
  for (const row of data as { content_items?: PersonItemRow | PersonItemRow[] | null }[]) {
    const item = itemFromPersonRow(oneEmbedded(row.content_items) as PersonItemRow);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  items.sort((a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? "") || b.id - a.id);
  return items;
}

const itemsByPersonSlug = unstable_cache(
  async (slug: string, limit: number) => loadItemsByPersonSlug(slug, limit),
  ["items-by-person-slug"],
  { revalidate: PROFILE_REVALIDATE_SECONDS },
);

// =================================================================
// QUERY: zatwierdzone wpisy w których występuje dana person (przez tag)
// One nested read instead of tag → ids → items → hydrate.
// =================================================================
export function getItemsByPersonSlug(slug: string, limit = 100): Promise<Item[]> {
  const size = Number.isFinite(limit) ? Math.min(999, Math.max(1, Math.floor(limit))) : 100;
  return itemsByPersonSlug(slug, size);
}

const PERSON_PUBLIC_COLUMNS = "id, name, slug, bio, photo_url, role";
const PERSON_IMAGE_COLUMNS = [
  "image_url",
  "image_source",
  "image_credit",
  "image_license",
  "image_license_url",
  "image_source_url",
  "image_width",
  "image_height",
  "image_disabled",
  "image_fetched_at",
  "youtube_channel_url",
  "youtube_image_url",
  "youtube_image_width",
  "youtube_image_height",
  "image_fallback_url",
  "image_fallback_credit",
  "image_fallback_license",
  "image_fallback_license_url",
  "image_fallback_source_url",
  "image_fallback_width",
  "image_fallback_height",
  "image_fallback_cropped",
].join(", ");

function profilePersonFromRow(row: Person & Record<string, unknown>): ProfilePerson {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    bio: row.bio,
    photo_url: row.photo_url,
    role: row.role,
    ...personImageFromUnknown(row),
  };
}

async function loadPersonBySlug(slug: string): Promise<ProfilePerson | null> {
  const extended = await supabase
    .from("people")
    .select(`${PERSON_PUBLIC_COLUMNS}, ${PERSON_IMAGE_COLUMNS}`)
    .eq("slug", slug)
    .maybeSingle();
  if (!extended.error) {
    return extended.data ? profilePersonFromRow(extended.data as unknown as Person & Record<string, unknown>) : null;
  }
  if (!isMissingPeopleImageColumn(extended.error)) {
    console.error("Błąd pobierania osoby:", extended.error.message);
    return null;
  }
  const basic = await supabase
    .from("people")
    .select(PERSON_PUBLIC_COLUMNS)
    .eq("slug", slug)
    .maybeSingle();
  if (basic.error) {
    console.error("Błąd pobierania osoby:", basic.error.message);
    return null;
  }
  if (!basic.data) return null;
  return { ...basic.data, ...emptyPersonImage() };
}

const personBySlug = unstable_cache(
  async (slug: string) => loadPersonBySlug(slug),
  ["person-by-slug"],
  { revalidate: PROFILE_REVALIDATE_SECONDS, tags: [PERSON_PROFILE_CACHE_TAG] },
);

// =================================================================
// QUERY: dane person po slugu
// =================================================================
export function getPersonBySlug(slug: string): Promise<ProfilePerson | null> {
  return personBySlug(slug);
}

type YoutubeSourceEmbed = {
  url?: string | null;
  type?: string | null;
  is_active?: boolean | null;
};

/** Active YouTube channel URLs linked through source_default_people. No other networks. */
export async function getPersonYouTubeUrls(personId: number): Promise<string[]> {
  if (!Number.isInteger(personId) || personId <= 0) return [];
  const { data, error } = await supabase
    .from("source_default_people")
    .select("sources!inner(url, type, is_active)")
    .eq("person_id", personId);
  if (error || !data) {
    if (error) console.error("Błąd pobierania kanałów YouTube:", error);
    return [];
  }
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const row of data as { sources: YoutubeSourceEmbed | YoutubeSourceEmbed[] | null }[]) {
    const sources = Array.isArray(row.sources) ? row.sources : row.sources ? [row.sources] : [];
    for (const source of sources) {
      if ((source.type ?? "").trim().toLowerCase() !== "youtube") continue;
      if (source.is_active !== true) continue;
      const url = source.url?.trim() ?? "";
      if (!url || seen.has(url)) continue;
      try {
        const parsed = new URL(url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      } catch {
        continue;
      }
      seen.add(url);
      urls.push(url);
    }
  }
  urls.sort((a, b) => a.localeCompare(b));
  return urls;
}

// =================================================================
// QUERY: dane show po slugu (z kategorią) i prowadzącymi
// =================================================================
export async function getShowBySlug(slug: string): Promise<Show | null> {
  const { data: show } = await supabase
    .from("shows")
    .select("*")
    .eq("slug", slug)
    .maybeSingle();

  if (!show) return null;

  let categoryName = null;
  let categorySlug = null;
  if (show.category_id) {
    const { data: cat } = await supabase
      .from("categories")
      .select("name, slug")
      .eq("id", show.category_id)
      .maybeSingle();
    categoryName = cat?.name || null;
    categorySlug = cat?.slug || null;
  }

  return {
    ...show,
    category_name: categoryName,
    category_slug: categorySlug,
  };
}

// =================================================================
// QUERY: prowadzący/regularni goście showa (poprzez source_default_people)
// =================================================================
export async function getShowHosts(showId: number): Promise<Person[]> {
  // Znajdź sources tego showa
  const { data: sources } = await supabase
    .from("sources")
    .select("id")
    .eq("show_id", showId);

  if (!sources || sources.length === 0) return [];

  const sourceIds = sources.map((s) => s.id);

  // Znajdź default_people dla tych sources
  const { data: defaults } = await supabase
    .from("source_default_people")
    .select("person_id")
    .in("source_id", sourceIds);

  const personIds = Array.from(new Set((defaults || []).map((d) => d.person_id)));
  if (personIds.length === 0) return [];

  const { data: people } = await supabase
    .from("people")
    .select("id, name, slug, bio, photo_url, role")
    .in("id", personIds);

  return people || [];
}

// =================================================================
// QUERY: lista wszystkich aktywnych standuperów (do sidebara)
// =================================================================
const allPeopleCached = unstable_cache(
  async (): Promise<Person[]> => {
    const { data } = await supabase
      .from("people")
      .select("id, name, slug, bio, photo_url, role")
      .eq("is_active", true)
      .order("name");
    return data || [];
  },
  ["all-active-people-v1"],
  { revalidate: PUBLIC_REVALIDATE_SECONDS, tags: [CATALOG_CACHE_TAG] },
);

export async function getAllPeople(): Promise<Person[]> {
  return allPeopleCached();
}

type PersonItemCountRow = {
  person_id: number | null;
  content_tags: { count: number }[] | { count: number } | null;
};

function approvedCountFromRow(row: PersonItemCountRow): number {
  const tags = row.content_tags;
  const entries = Array.isArray(tags) ? tags : tags ? [tags] : [];
  return entries.reduce((sum, entry) => {
    const n = Number(entry?.count);
    return sum + (Number.isFinite(n) ? n : 0);
  }, 0);
}

// Liczba zatwierdzonych pozycji (bez scalonych duplikatów) per osoba.
// Agregat PostgREST: content_items musi być w select, inaczej filtr statusu nie wchodzi do count.
const PERSON_COUNT_PAGE = 1000;

async function loadApprovedItemCounts(): Promise<Array<[number, number]>> {
  const counts = new Map<number, number>();

  for (let offset = 0; ; offset += PERSON_COUNT_PAGE) {
    const { data, error } = await supabase
      .from("tags")
      .select("person_id, content_tags(count, content_items!inner())")
      .eq("tag_type", "person")
      .eq("content_tags.content_items.status", "approved")
      .is("content_tags.content_items.merged_into_id", null)
      .order("person_id", { ascending: true })
      .range(offset, offset + PERSON_COUNT_PAGE - 1);

    if (error) {
      console.error("Blad liczenia pozycji:", error);
      break;
    }

    const rows = (data ?? []) as PersonItemCountRow[];
    for (const row of rows) {
      if (row.person_id == null) continue;
      counts.set(row.person_id, (counts.get(row.person_id) ?? 0) + approvedCountFromRow(row));
    }
    if (rows.length < PERSON_COUNT_PAGE) break;
  }

  return [...counts.entries()];
}

const approvedItemCountsCached = unstable_cache(loadApprovedItemCounts, ["approved-item-counts-v1"], {
  revalidate: PUBLIC_REVALIDATE_SECONDS,
  tags: [CATALOG_CACHE_TAG],
});

export const getApprovedItemCountsByPersonId = cache(async (): Promise<Map<number, number>> => {
  return new Map(await approvedItemCountsCached());
});

// =================================================================
// QUERY: lista wszystkich aktywnych shows (do sidebara/strony Formaty)
// =================================================================
export async function getAllShows(): Promise<Show[]> {
  const { data } = await supabase
    .from("shows")
    .select("id, name, slug, description, photo_url, category_id, youtube_channel_url, spotify_show_url, apple_podcasts_url, website_url")
    .eq("is_active", true)
    .order("name");

  return (data || []).map((s) => ({
    ...s,
    category_name: null,
    category_slug: null,
  }));
}

export type ShowLatestEpisode = {
  id: number;
  name: string;
  slug: string;
  latestDate: string | null;
};

type ShowLatestEpisodeRow = {
  id: number;
  name: string;
  slug: string;
  content_items: { published_at: string | null }[] | { published_at: string | null } | null;
};

function firstPublishedAt(items: ShowLatestEpisodeRow["content_items"]): string | null {
  const list = Array.isArray(items) ? items : items ? [items] : [];
  const published = list[0]?.published_at;
  return published || null;
}

// Aktywne formaty z datą ostatniego zatwierdzonego odcinka (bez shortów).
// Nazwy zostają A–Z; stopka i menu sortują po latestDate w footerShows.
const loadShowsWithLatestEpisode = unstable_cache(async (): Promise<ShowLatestEpisode[]> => {
  const { data: shortsCat } = await supabase
    .from("categories")
    .select("id")
    .eq("slug", "shorts")
    .maybeSingle();

  let query = supabase
    .from("shows")
    .select("id, name, slug, content_items(published_at)")
    .eq("is_active", true)
    .eq("content_items.status", "approved")
    .neq("content_items.content_type", "short")
    .is("content_items.merged_into_id", null)
    .order("name");

  if (shortsCat?.id != null) {
    query = query.neq("content_items.category_id", shortsCat.id);
  }

  const { data, error } = await query
    .order("published_at", {
      referencedTable: "content_items",
      ascending: false,
      nullsFirst: false,
    })
    .limit(1, { referencedTable: "content_items" });

  if (error) {
    console.error("Blad dat formatow:", error);
    return [];
  }

  return ((data ?? []) as ShowLatestEpisodeRow[]).map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    latestDate: firstPublishedAt(row.content_items),
  }));
}, ["shows-latest-episode-v1"], { revalidate: PUBLIC_REVALIDATE_SECONDS, tags: [CATALOG_CACHE_TAG] });

export const getShowsWithLatestEpisode = cache(async (): Promise<ShowLatestEpisode[]> => loadShowsWithLatestEpisode());

// =================================================================
// QUERY: shows w danej kategorii
// =================================================================
export async function getShowsByCategorySlug(slug: string): Promise<Show[]> {
  const { data: cat } = await supabase
    .from("categories")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();

  if (!cat) return [];

  const { data } = await supabase
    .from("shows")
    .select("id, name, slug, description, photo_url, category_id, youtube_channel_url, spotify_show_url, apple_podcasts_url, website_url")
    .eq("is_active", true)
    .eq("category_id", cat.id)
    .order("name");

  return (data || []).map((s) => ({
    ...s,
    category_name: null,
    category_slug: slug,
  }));
}

// =================================================================
// QUERY: lista wszystkich kategorii (do sidebara)
// =================================================================
export async function getAllCategories(): Promise<Category[]> {
  const { data } = await supabase
    .from("categories")
    .select("id, name, slug, description, display_order")
    .order("display_order");

  return data || [];
}

// =================================================================
// QUERY: dane kategorii po slugu
// =================================================================
export async function getCategoryBySlug(slug: string): Promise<Category | null> {
  const { data } = await supabase
    .from("categories")
    .select("id, name, slug, description, display_order")
    .eq("slug", slug)
    .maybeSingle();

  return data || null;
}
// =================================================================
// QUERY: nowości (ostatnie N dni, z auto-rozszerzaniem)
// =================================================================
type NoweQuery = {
  neq(column: "category_id", value: number): NoweQuery;
  not(column: "url", operator: "ilike", value: string): NoweQuery;
};

function excludeShortsFromNowe<Q>(query: Q, shortsCatId: number | null): Q {
  // categories.id = 4 zawsze wykluczone, nawet gdy lookup sluga sie nie uda.
  const builder = query as unknown as NoweQuery;
  let next = builder.neq("category_id", HOME_NOWE_SHORTS_CATEGORY_ID);
  if (shortsCatId != null && shortsCatId !== HOME_NOWE_SHORTS_CATEGORY_ID) {
    next = next.neq("category_id", shortsCatId);
  }
  // Shorty YouTube przypisane do Roast (albo innej kategorii) nadal maja URL /shorts/.
  return next.not("url", "ilike", `%${HOME_NOWE_SHORTS_URL_MATCH}%`) as unknown as Q;
}

async function loadRecentItems(days = 7, minItems = 3, maxDays = 30): Promise<Item[]> {
  // Lookup sluga lapie przemianowany wiersz Shorts; id 4 i tak jest stosowane.
  const { data: shortsCat } = await supabase
    .from("categories")
    .select("id")
    .eq("slug", "shorts")
    .maybeSingle();

  const shortsCatId = shortsCat?.id ?? null;
  let currentDays = days;

  while (currentDays <= maxDays) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - currentDays);

    const query = excludeShortsFromNowe(
      supabase
        .from("content_items")
        .select("id, title, url, thumbnail_url, published_at, source_id, show_id, category_id, episode_group_id, duration_seconds, is_paid, slug")
        .eq("status", "approved")
        .is("merged_into_id", null)
        .gte("published_at", cutoff.toISOString())
        .order("published_at", { ascending: false })
        .limit(20),
      shortsCatId,
    );

    const { data, error } = await query;

    if (error) {
      console.error("Blad pobierania nowosci:", error);
      return [];
    }

    if (data && data.length >= minItems) {
      return hydrateItems(data);
    }

    currentDays += 7;
  }

  // Fallback: ostatnie 20
  const fallbackQuery = excludeShortsFromNowe(
    supabase
      .from("content_items")
      .select("id, title, url, thumbnail_url, published_at, source_id, show_id, category_id, episode_group_id, duration_seconds, is_paid, slug")
      .eq("status", "approved")
      .is("merged_into_id", null)
      .order("published_at", { ascending: false })
      .limit(20),
    shortsCatId,
  );

  const { data } = await fallbackQuery;
  return hydrateItems(data || []);
}

const recentItemsCached = unstable_cache(
  async (days: number, minItems: number, maxDays: number) => loadRecentItems(days, minItems, maxDays),
  ["recent-items-v1"],
  { revalidate: PUBLIC_REVALIDATE_SECONDS, tags: [CATALOG_CACHE_TAG] },
);

export async function getRecentItems(days = 7, minItems = 3, maxDays = 30): Promise<Item[]> {
  return recentItemsCached(days, minItems, maxDays);
}

// =================================================================
// QUERY: polecane (is_featured = true)
// =================================================================
async function loadFeaturedItems(limit = HOME_FEATURED_LIMIT): Promise<Item[]> {
  const capped = Math.min(
    HOME_FEATURED_LIMIT,
    Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : HOME_FEATURED_LIMIT,
  );
  const { data, error } = await supabase
    .from("content_items")
    .select("id, title, url, thumbnail_url, published_at, source_id, show_id, category_id, episode_group_id, duration_seconds, is_paid, slug, featured_at")
    .eq("status", "approved")
    .eq("is_featured", true)
    .is("merged_into_id", null)
    .order("featured_at", { ascending: false, nullsFirst: false })
    .order("published_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(capped);

  if (error || !data) return [];
  const rows = data.map(({ featured_at: _featuredAt, ...item }) => item);
  return hydrateItems(rows);
}

const featuredItemsCached = unstable_cache(
  async (limit: number) => loadFeaturedItems(limit),
  ["featured-items-v1"],
  { revalidate: PUBLIC_REVALIDATE_SECONDS, tags: [CATALOG_CACHE_TAG] },
);

export async function getFeaturedItems(limit = HOME_FEATURED_LIMIT): Promise<Item[]> {
  const capped = Math.min(
    HOME_FEATURED_LIMIT,
    Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : HOME_FEATURED_LIMIT,
  );
  return featuredItemsCached(capped);
}

// =================================================================
// QUERY: wpisy z danym tagiem (paginacja po published_at desc)
// =================================================================
const ITEM_COLUMNS =
  "id, title, url, thumbnail_url, published_at, source_id, show_id, category_id, episode_group_id, duration_seconds, is_paid, slug";

type ContentItemRow = {
  id: number;
  title: string;
  url: string;
  thumbnail_url: string | null;
  published_at: string | null;
  source_id: number;
  show_id: number | null;
  category_id: number | null;
  episode_group_id: string | null;
  duration_seconds: number | null;
  is_paid: boolean;
  slug?: string | null;
};

export type PagedItems = {
  items: Item[];
  total: number;
};

export async function getItemsByTagSlugPage(
  tagSlug: string,
  limit = 24,
  offset = 0,
): Promise<PagedItems> {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 24;
  const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;

  const { data: tag, error: tagError } = await supabase
    .from("tags")
    .select("id")
    .eq("slug", tagSlug)
    .maybeSingle();

  if (tagError || !tag) return { items: [], total: 0 };

  const query = supabase
    .from("content_items")
    .select(`${ITEM_COLUMNS}, content_tags!inner(tag_id)`, { count: "exact" })
    .eq("status", "approved")
    .is("merged_into_id", null)
    .eq("content_tags.tag_id", tag.id)
    .order("published_at", { ascending: false })
    .order("id", { ascending: false });

  const { data, error, count } = await query.range(safeOffset, safeOffset + safeLimit - 1);

  // Zakres poza koncem zbioru (416) nie zwraca count — dolicz osobno, zeby pager mogl wrocic na ostatnia strone.
  if (error?.code === "PGRST103") {
    const { count: total, error: countError } = await supabase
      .from("content_items")
      .select("id, content_tags!inner(tag_id)", { count: "exact", head: true })
      .eq("status", "approved")
      .is("merged_into_id", null)
      .eq("content_tags.tag_id", tag.id);
    if (countError) {
      console.error("Blad pobierania tagu:", countError);
      return { items: [], total: 0 };
    }
    return { items: [], total: total ?? 0 };
  }

  if (error || !data) {
    console.error("Blad pobierania tagu:", error);
    return { items: [], total: 0 };
  }

  const rows: ContentItemRow[] = data.map((row) => {
    const { content_tags: _embedded, ...item } = row as ContentItemRow & { content_tags?: unknown };
    return item;
  });

  return {
    items: await hydrateItems(rows),
    total: count ?? 0,
  };
}

const itemsByTagCached = unstable_cache(
  async (tagSlug: string, limit: number, offset: number) => {
    const { items } = await getItemsByTagSlugPage(tagSlug, limit, offset);
    return items;
  },
  ["items-by-tag-v1"],
  { revalidate: PUBLIC_REVALIDATE_SECONDS, tags: [CATALOG_CACHE_TAG] },
);

export async function getItemsByTagSlug(tagSlug: string, limit = 10, offset = 0): Promise<Item[]> {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 10;
  const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
  return itemsByTagCached(tagSlug, safeLimit, safeOffset);
}

// =================================================================
// QUERY: strona kategorii (published_at desc) z dokładnym count
// =================================================================
export async function getItemsByCategorySlugPage(
  slug: string,
  limit = PUBLIC_LISTING_PAGE_SIZE,
  offset = 0,
): Promise<PagedItems> {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : PUBLIC_LISTING_PAGE_SIZE;
  const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;

  const { data: cat, error: catError } = await supabase
    .from("categories")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();

  if (catError || !cat) return { items: [], total: 0 };

  const { data, error, count } = await supabase
    .from("content_items")
    .select(ITEM_COLUMNS, { count: "exact" })
    .eq("status", "approved")
    .eq("category_id", cat.id)
    .is("merged_into_id", null)
    .order("published_at", { ascending: false })
    .order("id", { ascending: false })
    .range(safeOffset, safeOffset + safeLimit - 1);

  // Zakres poza końcem zbioru (416) nie zwraca count — dolicz osobno, żeby pager mógł wrócić na ostatnią stronę.
  if (error?.code === "PGRST103") {
    const { count: total, error: countError } = await supabase
      .from("content_items")
      .select("id", { count: "exact", head: true })
      .eq("status", "approved")
      .eq("category_id", cat.id)
      .is("merged_into_id", null);
    if (countError) {
      console.error("Blad pobierania kategorii:", countError);
      return { items: [], total: 0 };
    }
    return { items: [], total: total ?? 0 };
  }

  if (error || !data) {
    console.error("Blad pobierania kategorii:", error);
    return { items: [], total: 0 };
  }

  return {
    items: await hydrateItems(data as ContentItemRow[]),
    total: count ?? 0,
  };
}

// =================================================================
// QUERY: strona odcinków formatu (DESC), total po zmergowaniu show_id i źródeł
// =================================================================
const EPISODE_STAMP_PAGE = 1000;
const EPISODE_STAMP_CAP = 100;

type EpisodeStampRow = {
  id: number;
  published_at: string | null;
  title: string | null;
  show_id: number | null;
};

function episodeStampQuery(shortsCatId: number | null) {
  let query = supabase
    .from("content_items")
    .select("id, title, published_at, show_id")
    .eq("status", "approved")
    .neq("content_type", "short")
    .is("merged_into_id", null)
    .order("id", { ascending: true });
  if (shortsCatId != null) query = query.neq("category_id", shortsCatId);
  return query;
}

async function scanEpisodeStamps(
  load: (from: number, to: number) => PromiseLike<{
    data: unknown;
    error: { message?: string } | null;
  }>,
): Promise<EpisodeStampRow[] | null> {
  const rows: EpisodeStampRow[] = [];
  for (let page = 0; page < EPISODE_STAMP_CAP; page += 1) {
    const from = page * EPISODE_STAMP_PAGE;
    const { data, error } = await load(from, from + EPISODE_STAMP_PAGE - 1);
    if (error) {
      console.error("Blad pobierania odcinkow:", error);
      return null;
    }
    const batch = (data ?? []) as EpisodeStampRow[];
    rows.push(...batch);
    if (batch.length < EPISODE_STAMP_PAGE) return rows;
  }
  console.error("Blad pobierania odcinkow: przekroczono limit skanu");
  return null;
}

async function loadShowEpisodesPage(
  slug: string,
  limit = PUBLIC_LISTING_PAGE_SIZE,
  offset = 0,
): Promise<PagedItems> {
  const { data: show, error: showError } = await supabase
    .from("shows")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();
  if (showError || !show) return { items: [], total: 0 };

  const [sourcesRes, shortsCatRes] = await Promise.all([
    supabase.from("sources").select("id").eq("show_id", show.id),
    supabase.from("categories").select("id").eq("slug", "shorts").maybeSingle(),
  ]);
  if (sourcesRes.error) {
    console.error("Blad pobierania odcinkow:", sourcesRes.error);
    return { items: [], total: 0 };
  }

  const sourceIds = (sourcesRes.data || []).map((source: { id: number }) => source.id);
  const shortsCatId = shortsCatRes.data?.id ?? null;

  const [byShow, bySource] = await Promise.all([
    scanEpisodeStamps((from, to) => episodeStampQuery(shortsCatId).eq("show_id", show.id).range(from, to)),
    sourceIds.length === 0
      ? Promise.resolve([])
      : scanEpisodeStamps((from, to) => episodeStampQuery(shortsCatId).in("source_id", sourceIds).range(from, to)),
  ]);
  if (!byShow || !bySource) return { items: [], total: 0 };

  const merged = mergeShowEpisodes(byShow, bySource);
  const slots = collapseBy(merged, (row) => ({
    id: row.id,
    title: row.title ?? "",
    showId: row.show_id,
    publishedAt: row.published_at,
  }));
  const window = pageShowEpisodes(slots, offset, limit);
  if (window.episodes.length === 0) return { items: [], total: window.total };

  const ids = window.episodes.flatMap((slot) => slot.parts.map((part) => part.id));
  const { data, error } = await supabase.from("content_items").select(ITEM_COLUMNS).in("id", ids);
  if (error || !data) {
    console.error("Blad pobierania odcinkow:", error);
    return { items: [], total: window.total };
  }

  const byId = new Map((data as ContentItemRow[]).map((row) => [row.id, row]));
  const ordered = ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });

  return {
    items: await hydrateItems(ordered),
    total: window.total,
  };
}

const showEpisodesCached = unstable_cache(
  async (slug: string, limit: number, offset: number) => loadShowEpisodesPage(slug, limit, offset),
  ["show-episodes-v1"],
  { revalidate: PUBLIC_REVALIDATE_SECONDS, tags: [CATALOG_CACHE_TAG] },
);

export async function getShowEpisodesPage(
  slug: string,
  limit = PUBLIC_LISTING_PAGE_SIZE,
  offset = 0,
): Promise<PagedItems> {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : PUBLIC_LISTING_PAGE_SIZE;
  const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
  return showEpisodesCached(slug, safeLimit, safeOffset);
}

const SITEMAP_LINK_PAGE = 1000;
const SITEMAP_LINK_CAP = 100;

function sitemapLinkId(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

async function scanSitemapLinks(
  load: (from: number, to: number) => PromiseLike<{
    data: unknown;
    error: { message?: string } | null;
  }>,
): Promise<Record<string, unknown>[] | null> {
  const rows: Record<string, unknown>[] = [];
  for (let page = 0; page < SITEMAP_LINK_CAP; page += 1) {
    const from = page * SITEMAP_LINK_PAGE;
    const { data, error } = await load(from, from + SITEMAP_LINK_PAGE - 1);
    if (error) {
      console.error("Blad odcinkow do sitemapy:", error);
      return null;
    }
    const batch = (data ?? []) as Record<string, unknown>[];
    rows.push(...batch);
    if (batch.length < SITEMAP_LINK_PAGE) return rows;
  }
  console.error("Blad odcinkow do sitemapy: przekroczono limit skanu");
  return null;
}

/**
 * Active shows that have at least one public episode.
 * Same episode as the format page: approved, not a short, not merged,
 * attached by show_id or by a source of that show.
 * A failed scan returns every active show, so a transient error does not
 * drop the whole format list from the sitemap.
 */
export async function getSitemapShows(): Promise<Show[]> {
  const [shows, shortsCat, sourceRows] = await Promise.all([
    getAllShows(),
    supabase.from("categories").select("id").eq("slug", "shorts").maybeSingle(),
    scanSitemapLinks((from, to) =>
      supabase
        .from("sources")
        .select("id, show_id")
        .not("show_id", "is", null)
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);
  const shortsCatId = shortsCat.data?.id ?? null;

  const episodeRows = await scanSitemapLinks((from, to) => {
    let query = supabase
      .from("content_items")
      .select("show_id, source_id")
      .eq("status", "approved")
      .neq("content_type", "short")
      .is("merged_into_id", null)
      .order("id", { ascending: true });
    if (shortsCatId != null) query = query.neq("category_id", shortsCatId);
    return query.range(from, to);
  });

  if (!episodeRows || !sourceRows) return shows;

  const allowed = new Set(
    showSlugsWithEpisodes(
      shows.map((show) => ({ id: show.id, slug: show.slug })),
      episodeRows.map((row) => ({
        showId: sitemapLinkId(row.show_id),
        sourceId: sitemapLinkId(row.source_id),
      })),
      sourceRows.map((row) => ({
        id: sitemapLinkId(row.id) ?? -1,
        showId: sitemapLinkId(row.show_id),
      })),
    ),
  );
  return shows.filter((show) => allowed.has(show.slug));
}

// =================================================================
// QUERY: strona kategorii z filtrem osoby, tagu i tytułu (dokładny count)
// =================================================================
export type CategoryFacetPerson = { slug: string; name: string };
export type CategoryFacetTag = { name: string; slug: string; tag_type: string };

export type CategoryBrowse = {
  items: Item[];
  total: number;
  people: CategoryFacetPerson[];
  tags: CategoryFacetTag[];
};

export type CategoryBrowseQuery = {
  limit?: number;
  offset?: number;
  personSlug?: string;
  tagSlug?: string;
  search?: string;
};

const CATEGORY_BROWSE_MAX = 100;
const FACET_PAGE = 1000;

function escapeIlike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function sortByPolishName<T extends { name: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.name.localeCompare(b.name, "pl"));
}

type ItemFilter = {
  categoryId: number | null;
  tagIds: number[];
  search: string;
};

const LINK_ALIASES = ["person_link", "topic_link", "extra_link"] as const;

/** One row per tag id. The base tag (specjale) and the optional person/topic filters share this list. */
function browseTagIds(baseId: number | null, extraIds: Array<number | null>): number[] {
  const ids: number[] = [];
  const push = (id: number | null) => {
    if (id == null || ids.includes(id)) return;
    ids.push(id);
  };
  push(baseId);
  for (const id of extraIds) push(id);
  return ids.slice(0, LINK_ALIASES.length);
}

function browseSelect(filter: ItemFilter, columns: string): string {
  if (filter.tagIds.length === 0) return columns;
  if (filter.tagIds.length === 1) return `${columns}, content_tags!inner(tag_id)`;
  const embeds = filter.tagIds.map((_, index) => `${LINK_ALIASES[index]}:content_tags!inner(tag_id)`);
  return `${columns}, ${embeds.join(", ")}`;
}

type ItemQuery = {
  eq: (column: string, value: unknown) => ItemQuery;
  is: (column: string, value: null) => ItemQuery;
  ilike: (column: string, value: string) => ItemQuery;
};

// Aliasy zagnieżdżeń (person_link) nie są kolumnami tabeli — filtr idzie po nich jako po relacji.
function applyItemFilter<Q>(query: Q, filter: ItemFilter): Q {
  let next = query as unknown as ItemQuery;
  next = next.eq("status", "approved");
  if (filter.categoryId != null) next = next.eq("category_id", filter.categoryId);
  next = next.is("merged_into_id", null);
  if (filter.tagIds.length === 1) {
    next = next.eq("content_tags.tag_id", filter.tagIds[0]);
  } else {
    filter.tagIds.forEach((id, index) => {
      next = next.eq(`${LINK_ALIASES[index]}.tag_id`, id);
    });
  }
  if (filter.search) next = next.ilike("title", `%${escapeIlike(filter.search)}%`);
  return next as unknown as Q;
}

async function listPeopleInCategory(categoryId: number): Promise<CategoryFacetPerson[]> {
  const map = new Map<string, string>();
  for (let offset = 0; ; offset += FACET_PAGE) {
    const { data, error } = await supabase
      .from("tags")
      .select("slug, name, content_tags!inner(content_items!inner(id))")
      .eq("tag_type", "person")
      .eq("content_tags.content_items.status", "approved")
      .eq("content_tags.content_items.category_id", categoryId)
      .is("content_tags.content_items.merged_into_id", null)
      .order("slug", { ascending: true })
      .range(offset, offset + FACET_PAGE - 1);
    if (error) {
      console.error("Blad pobierania standuperow kategorii:", error);
      break;
    }
    const rows = (data ?? []) as { slug: string; name: string }[];
    for (const row of rows) {
      if (row.slug && row.name) map.set(row.slug, row.name);
    }
    if (rows.length < FACET_PAGE) break;
  }
  return sortByPolishName([...map.entries()].map(([slug, name]) => ({ slug, name })));
}

async function listTagsInCategory(categoryId: number): Promise<CategoryFacetTag[]> {
  const map = new Map<string, CategoryFacetTag>();
  for (let offset = 0; ; offset += FACET_PAGE) {
    const { data, error } = await supabase
      .from("tags")
      .select("slug, name, tag_type, content_tags!inner(content_items!inner(id))")
      .neq("tag_type", "person")
      .eq("content_tags.content_items.status", "approved")
      .eq("content_tags.content_items.category_id", categoryId)
      .is("content_tags.content_items.merged_into_id", null)
      .order("slug", { ascending: true })
      .range(offset, offset + FACET_PAGE - 1);
    if (error) {
      console.error("Blad pobierania tagow kategorii:", error);
      break;
    }
    const rows = (data ?? []) as CategoryFacetTag[];
    for (const row of rows) {
      if (row.slug && row.name && row.tag_type) map.set(row.slug, row);
    }
    if (rows.length < FACET_PAGE) break;
  }
  return sortByPolishName([...map.values()]);
}

async function findTagId(slug: string, person: boolean): Promise<number | null> {
  let query = supabase.from("tags").select("id").eq("slug", slug);
  query = person ? query.eq("tag_type", "person") : query.neq("tag_type", "person");
  const { data, error } = await query.maybeSingle();
  if (error || !data) return null;
  return data.id;
}

function stripBrowseEmbeds(row: ContentItemRow & {
  content_tags?: unknown;
  person_link?: unknown;
  topic_link?: unknown;
  extra_link?: unknown;
}): ContentItemRow {
  const {
    content_tags: _contentTags,
    person_link: _personLink,
    topic_link: _topicLink,
    extra_link: _extraLink,
    ...item
  } = row;
  return item;
}

async function countFilteredItems(filter: ItemFilter): Promise<number> {
  const { count, error } = await applyItemFilter(
    supabase.from("content_items").select(browseSelect(filter, "id"), { count: "exact", head: true }),
    filter,
  );
  if (error) {
    console.error("Blad liczenia kategorii:", error);
    return 0;
  }
  return count ?? 0;
}

async function pageFilteredItems(filter: ItemFilter, limit: number, offset: number): Promise<PagedItems> {
  const { data, error, count } = await applyItemFilter(
    supabase.from("content_items").select(browseSelect(filter, ITEM_COLUMNS), { count: "exact" }),
    filter,
  )
    .order("published_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error?.code === "PGRST103") {
    return { items: [], total: await countFilteredItems(filter) };
  }
  if (error || !data) {
    console.error("Blad pobierania kategorii:", error);
    return { items: [], total: 0 };
  }

  const rows = (data as unknown as Array<ContentItemRow & {
    content_tags?: unknown;
    person_link?: unknown;
    topic_link?: unknown;
    extra_link?: unknown;
  }>).map(stripBrowseEmbeds);

  return {
    items: await hydrateItems(rows),
    total: count ?? 0,
  };
}

function normalizeBrowseQuery(query: CategoryBrowseQuery) {
  const limit = Number.isFinite(query.limit)
    ? Math.min(CATEGORY_BROWSE_MAX, Math.max(1, Math.floor(query.limit!)))
    : PUBLIC_LISTING_PAGE_SIZE;
  const offset = Number.isFinite(query.offset) ? Math.max(0, Math.floor(query.offset!)) : 0;
  return {
    limit,
    offset,
    personSlug: query.personSlug?.trim() ?? "",
    tagSlug: query.tagSlug?.trim() ?? "",
    search: query.search?.trim() ?? "",
  };
}

async function loadCategoryBrowse(slug: string, query: CategoryBrowseQuery = {}): Promise<CategoryBrowse> {
  const empty: CategoryBrowse = { items: [], total: 0, people: [], tags: [] };
  const { limit, offset, personSlug, tagSlug, search } = normalizeBrowseQuery(query);

  const [catRes, personTagId, contentTagId] = await Promise.all([
    supabase.from("categories").select("id").eq("slug", slug).maybeSingle(),
    personSlug ? findTagId(personSlug, true) : Promise.resolve(null),
    tagSlug ? findTagId(tagSlug, false) : Promise.resolve(null),
  ]);
  const cat = catRes.data;
  if (catRes.error) throw new Error("category browse");
  if (!cat) return empty;

  const tagIds = browseTagIds(null, [personTagId, contentTagId]);
  const invalid = (personSlug && personTagId == null) || (tagSlug && contentTagId == null);
  const [people, tags, page] = await Promise.all([
    listPeopleInCategory(cat.id),
    listTagsInCategory(cat.id),
    invalid
      ? Promise.resolve({ items: [], total: 0 })
      : pageFilteredItems({ categoryId: cat.id, tagIds, search }, limit, offset),
  ]);
  return { items: page.items, total: page.total, people, tags };
}

const categoryBrowseCached = unstable_cache(
  async (slug: string, limit: number, offset: number, personSlug: string, tagSlug: string, search: string) =>
    loadCategoryBrowse(slug, { limit, offset, personSlug, tagSlug, search }),
  ["category-browse-v1"],
  { revalidate: PUBLIC_REVALIDATE_SECONDS, tags: [CATALOG_CACHE_TAG] },
);

export async function getCategoryBrowse(slug: string, query: CategoryBrowseQuery = {}): Promise<CategoryBrowse> {
  const normalized = normalizeBrowseQuery(query);
  try {
    return await categoryBrowseCached(
      slug,
      normalized.limit,
      normalized.offset,
      normalized.personSlug,
      normalized.tagSlug,
      normalized.search,
    );
  } catch (error) {
    console.error("Blad pobierania kategorii:", error);
    return { items: [], total: 0, people: [], tags: [] };
  }
}

const FACET_ID_PAGE = 1000;
const FACET_LINK_CHUNK = 80;
const FACET_LINK_LIMIT = 1000;

type FacetTagRow = { slug: string; name: string; tag_type: string };

function asFacetTag(value: unknown): FacetTagRow | null {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row !== "object") return null;
  const tag = row as Partial<FacetTagRow>;
  if (!tag.slug || !tag.name || !tag.tag_type) return null;
  return { slug: tag.slug, name: tag.name, tag_type: tag.tag_type };
}

async function listItemIdsForTag(tagId: number): Promise<number[] | null> {
  const ids: number[] = [];
  for (let offset = 0; ; offset += FACET_ID_PAGE) {
    const { data, error } = await supabase
      .from("content_tags")
      .select("content_item_id, content_items!inner(status, merged_into_id)")
      .eq("tag_id", tagId)
      .eq("content_items.status", "approved")
      .is("content_items.merged_into_id", null)
      .order("content_item_id", { ascending: true })
      .range(offset, offset + FACET_ID_PAGE - 1);
    if (error) {
      console.error("Blad pobierania facetow tagu:", error);
      return null;
    }
    const rows = (data ?? []) as { content_item_id: number }[];
    for (const row of rows) ids.push(row.content_item_id);
    if (rows.length < FACET_ID_PAGE) break;
  }
  return ids;
}

async function readTagLinks(itemIds: number[]): Promise<FacetTagRow[] | null> {
  if (itemIds.length === 0) return [];
  const { data, error } = await supabase
    .from("content_tags")
    .select("tags!inner(slug, name, tag_type)")
    .in("content_item_id", itemIds)
    .limit(FACET_LINK_LIMIT);
  if (error) {
    console.error("Blad pobierania facetow tagu:", error);
    return null;
  }
  const rows = data ?? [];
  if (rows.length >= FACET_LINK_LIMIT && itemIds.length > 1) {
    const mid = Math.ceil(itemIds.length / 2);
    const [left, right] = await Promise.all([
      readTagLinks(itemIds.slice(0, mid)),
      readTagLinks(itemIds.slice(mid)),
    ]);
    if (!left || !right) return null;
    return [...left, ...right];
  }
  const tags: FacetTagRow[] = [];
  for (const row of rows) {
    const tag = asFacetTag((row as { tags?: unknown }).tags);
    if (tag) tags.push(tag);
  }
  return tags;
}

async function listFacetsForTag(tagId: number): Promise<{ people: CategoryFacetPerson[]; tags: CategoryFacetTag[] } | null> {
  const itemIds = await listItemIdsForTag(tagId);
  if (!itemIds) return null;
  const people = new Map<string, string>();
  const tags = new Map<string, CategoryFacetTag>();
  const chunks: number[][] = [];
  for (let offset = 0; offset < itemIds.length; offset += FACET_LINK_CHUNK) {
    chunks.push(itemIds.slice(offset, offset + FACET_LINK_CHUNK));
  }
  const batches = await Promise.all(chunks.map((chunk) => readTagLinks(chunk)));
  for (const links of batches) {
    if (!links) return null;
    for (const tag of links) {
      if (tag.tag_type === "person") {
        people.set(tag.slug, tag.name);
        continue;
      }
      if (!tags.has(tag.slug)) tags.set(tag.slug, tag);
    }
  }
  return {
    people: sortByPolishName([...people.entries()].map(([slug, name]) => ({ slug, name }))),
    tags: sortByPolishName([...tags.values()]),
  };
}

/**
 * Tag listing (specjale) with the same person, topic and title filters as a category.
 * The defining tag is not returned as a chip — the whole page already is that tag.
 */
export async function getTagBrowse(tagSlug: string, query: CategoryBrowseQuery = {}): Promise<CategoryBrowse> {
  const empty: CategoryBrowse = { items: [], total: 0, people: [], tags: [] };
  const { limit, offset, personSlug, tagSlug: extraSlug, search } = normalizeBrowseQuery(query);
  const extraIsBase = extraSlug === tagSlug;

  const [baseRes, personTagId, contentTagId] = await Promise.all([
    supabase.from("tags").select("id, slug").eq("slug", tagSlug).maybeSingle(),
    personSlug ? findTagId(personSlug, true) : Promise.resolve(null),
    extraSlug && !extraIsBase ? findTagId(extraSlug, false) : Promise.resolve(null),
  ]);
  const base = baseRes.data;
  if (baseRes.error || !base) return empty;

  const invalid = (personSlug && personTagId == null) || (extraSlug && !extraIsBase && contentTagId == null);
  const [facets, page] = await Promise.all([
    listFacetsForTag(base.id),
    invalid
      ? Promise.resolve({ items: [] as Item[], total: 0 })
      : pageFilteredItems(
        {
          categoryId: null,
          tagIds: browseTagIds(base.id, [personTagId, extraIsBase ? null : contentTagId]),
          search,
        },
        limit,
        offset,
      ),
  ]);
  if (!facets) return empty;

  const tags = facets.tags.filter((tag) => tag.slug !== base.slug);
  return { items: page.items, total: page.total, people: facets.people, tags };
}

// =================================================================
// QUERY: formaty gdzie dana osoba jest domyslnym standuperem
// =================================================================
async function loadDefaultShowsForPerson(personId: number): Promise<{
  show: Show;
  totalCount: number;
  latestDate: string | null;
  latestThumbnail: string | null;
}[]> {
  const { data: defaults } = await supabase
    .from("show_default_people")
    .select("show_id")
    .eq("person_id", personId);

  const showIds = (defaults || []).map((d: { show_id: number }) => d.show_id);
  if (showIds.length === 0) return [];

  const { data: shows } = await supabase
    .from("shows")
    .select("id, name, slug, description, photo_url, category_id, youtube_channel_url, spotify_show_url, apple_podcasts_url, website_url")
    .in("id", showIds)
    .eq("is_active", true);

  if (!shows?.length) return [];

  const { data: items } = await supabase
    .from("content_items")
    .select("show_id, published_at, thumbnail_url")
    .in("show_id", showIds)
    .eq("status", "approved")
    .is("merged_into_id", null);

  const countMap = new Map<number, number>();
  const latestMap = new Map<number, string>();
  const thumbnailMap = new Map<number, string>();
  for (const item of items || []) {
    countMap.set(item.show_id, (countMap.get(item.show_id) || 0) + 1);
    const cur = latestMap.get(item.show_id);
    if (!cur || item.published_at > cur) {
      latestMap.set(item.show_id, item.published_at);
      if (item.thumbnail_url) thumbnailMap.set(item.show_id, item.thumbnail_url);
    }
  }

  return shows.map((s: { id: number; name: string; slug: string; description: string | null; photo_url: string | null; category_id: number | null; youtube_channel_url: string | null; spotify_show_url: string | null; apple_podcasts_url: string | null; website_url: string | null }) => ({
    show: { ...s, category_name: null, category_slug: null },
    totalCount: countMap.get(s.id) || 0,
    latestDate: latestMap.get(s.id) || null,
    latestThumbnail: thumbnailMap.get(s.id) || null,
  }));
}

const defaultShowsForPerson = unstable_cache(
  async (personId: number) => loadDefaultShowsForPerson(personId),
  ["default-shows-for-person"],
  { revalidate: PROFILE_REVALIDATE_SECONDS },
);

export function getDefaultShowsForPerson(personId: number) {
  return defaultShowsForPerson(personId);
}

// =================================================================
// QUERY: wyszukiwanie globalne
// =================================================================
const SEARCH_ENTITY_LIMIT = 10;
const SEARCH_SHOW_SCAN = 200;

const SEARCH_SHOW_COLUMNS =
  "id, name, slug, description, photo_url, category_id, youtube_channel_url, spotify_show_url, apple_podcasts_url, website_url";

type ShowSearchRow = {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  photo_url: string | null;
  category_id: number | null;
  youtube_channel_url: string | null;
  spotify_show_url: string | null;
  apple_podcasts_url: string | null;
  website_url: string | null;
};

export type SearchAllResult = {
  people: Person[];
  shows: Show[];
  items: Item[];
  itemTotal: number;
  facets: SearchFacet[];
  wszystkoCount: number;
  categories: { slug: string }[];
};

type TitleMatchFilter = {
  categoryId?: number;
  tagId?: number;
};

type TitleQuery = {
  eq: (column: string, value: unknown) => TitleQuery;
  is: (column: string, value: null) => TitleQuery;
  ilike: (column: string, value: string) => TitleQuery;
  order: (column: string, options: { ascending: boolean }) => TitleQuery;
  range: (from: number, to: number) => PromiseLike<{
    data: unknown;
    error: { code?: string; message?: string } | null;
    count: number | null;
  }>;
  then: PromiseLike<{
    data: unknown;
    error: { message?: string } | null;
    count: number | null;
  }>["then"];
};

function applyTitleFilter<Q>(query: Q, pattern: string, filter: TitleMatchFilter): Q {
  let next = query as unknown as TitleQuery;
  next = next.eq("status", "approved").is("merged_into_id", null).ilike("title", pattern);
  if (filter.categoryId != null) next = next.eq("category_id", filter.categoryId);
  if (filter.tagId != null) next = next.eq("content_tags.tag_id", filter.tagId);
  return next as unknown as Q;
}

async function countTitleMatches(pattern: string, filter: TitleMatchFilter): Promise<number> {
  const selected = filter.tagId != null
    ? supabase.from("content_items").select("id, content_tags!inner(tag_id)", { count: "exact", head: true })
    : supabase.from("content_items").select("id", { count: "exact", head: true });
  const { count, error } = await applyTitleFilter(selected, pattern, filter);
  if (error) {
    console.error("Blad liczenia wyszukiwania:", error);
    return 0;
  }
  return count ?? 0;
}

async function pageTitleMatches(
  pattern: string,
  filter: TitleMatchFilter,
  limit: number,
  offset: number,
): Promise<{ rows: ContentItemRow[]; total: number }> {
  const selected = filter.tagId != null
    ? supabase.from("content_items").select(`${ITEM_COLUMNS}, content_tags!inner(tag_id)`, { count: "exact" })
    : supabase.from("content_items").select(ITEM_COLUMNS, { count: "exact" });
  const { data, error, count } = await applyTitleFilter(selected, pattern, filter)
    .order("published_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error?.code === "PGRST103") {
    return { rows: [], total: await countTitleMatches(pattern, filter) };
  }
  if (error || !data) {
    console.error("Blad wyszukiwania wpisow:", error);
    return { rows: [], total: 0 };
  }

  const rows = (data as Array<ContentItemRow & { content_tags?: unknown }>).map((row) => {
    const { content_tags: _tags, ...item } = row;
    return item;
  });
  return { rows, total: count ?? 0 };
}

function showCountsByCategory(rows: readonly { category_id: number | null }[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const row of rows) {
    if (row.category_id == null) continue;
    counts.set(row.category_id, (counts.get(row.category_id) ?? 0) + 1);
  }
  return counts;
}

async function loadSearchAll(
  q: string,
  options?: { categorySlug?: string | null; page?: number; pageSize?: number },
): Promise<SearchAllResult> {
  const term = q.trim();
  const pageSize = Number.isFinite(options?.pageSize)
    ? Math.max(1, Math.floor(options?.pageSize ?? SEARCH_RESULT_LIMIT))
    : SEARCH_RESULT_LIMIT;
  const page = Number.isFinite(options?.page) ? Math.max(1, Math.floor(options?.page ?? 1)) : 1;
  const requested = options?.categorySlug?.trim().toLowerCase() ?? "";
  const empty: SearchAllResult = {
    people: [],
    shows: [],
    items: [],
    itemTotal: 0,
    facets: [],
    wszystkoCount: 0,
    categories: [],
  };
  if (!term) return empty;

  const pattern = `%${escapeIlike(term)}%`;
  const [categories, specialTagRes] = await Promise.all([
    getAllCategories(),
    supabase
      .from("tags")
      .select("id")
      .eq("slug", SPECJALE_TAG_SLUG)
      .neq("tag_type", "person")
      .maybeSingle(),
  ]);

  const known = categories.some((category) => category.slug === requested);
  const specjale = requested === SPECJALE_SEARCH_SLUG;
  const applied = known || specjale ? requested : "";
  const activeCategory = known ? categories.find((category) => category.slug === applied) ?? null : null;
  const specialTagId = specialTagRes.data?.id ?? null;
  const itemFilter: TitleMatchFilter = specjale
    ? { tagId: specialTagId ?? -1 }
    : activeCategory
      ? { categoryId: activeCategory.id }
      : {};

  const offset = (page - 1) * pageSize;
  const peoplePromise = applied
    ? supabase
      .from("people")
      .select("id", { count: "exact", head: true })
      .ilike("name", pattern)
      .eq("is_active", true)
    : supabase
      .from("people")
      .select("id, name, slug, bio, photo_url, role", { count: "exact" })
      .ilike("name", pattern)
      .eq("is_active", true)
      .order("name")
      .limit(SEARCH_ENTITY_LIMIT);
  const [peopleRes, showsRes, itemTotal, specjaleCount, categoryItemCounts, itemPage] = await Promise.all([
    peoplePromise,
    supabase
      .from("shows")
      .select(SEARCH_SHOW_COLUMNS, { count: "exact" })
      .ilike("name", pattern)
      .eq("is_active", true)
      .order("name")
      .limit(SEARCH_SHOW_SCAN),
    countTitleMatches(pattern, {}),
    specialTagId == null ? Promise.resolve(0) : countTitleMatches(pattern, { tagId: specialTagId }),
    Promise.all(categories.map((category) => countTitleMatches(pattern, { categoryId: category.id }))),
    specjale && specialTagId == null
      ? Promise.resolve({ rows: [] as ContentItemRow[], total: 0 })
      : pageTitleMatches(pattern, itemFilter, pageSize, offset),
  ]);

  if (peopleRes.error) console.error("Blad wyszukiwania osob:", peopleRes.error);
  if (showsRes.error) console.error("Blad wyszukiwania formatow:", showsRes.error);

  const showRows = (showsRes.data ?? []) as ShowSearchRow[];
  const showsByCategory = showCountsByCategory(showRows);
  const categoryMeta = new Map(categories.map((category) => [category.id, category]));
  const toShow = (row: ShowSearchRow): Show => {
    const category = row.category_id != null ? categoryMeta.get(row.category_id) : null;
    return {
      ...row,
      category_name: category?.name ?? null,
      category_slug: category?.slug ?? null,
    };
  };

  const visibleShows = (activeCategory
    ? showRows.filter((row) => row.category_id === activeCategory.id)
    : showRows
  ).slice(0, SEARCH_ENTITY_LIMIT).map(toShow);

  const { wszystkoCount, facets } = buildSearchFacets({
    categories: categories.map((category, index) => ({
      slug: category.slug,
      name: category.name,
      displayOrder: category.display_order,
      itemCount: categoryItemCounts[index] ?? 0,
      showCount: showsByCategory.get(category.id) ?? 0,
    })),
    specjaleCount,
    peopleCount: peopleRes.count ?? 0,
    showsCount: showsRes.count ?? showRows.length,
    itemCount: itemTotal,
  });

  const items = await hydrateItems(
    dedupeSearchItems(itemPage.rows).slice(0, pageSize),
  );

  return {
    people: applied ? [] : ((peopleRes.data ?? []) as unknown as Person[]),
    shows: specjale ? [] : visibleShows,
    items,
    itemTotal: itemPage.total,
    facets,
    wszystkoCount,
    categories: categories.map((category) => ({ slug: category.slug })),
  };
}

const searchAllCached = unstable_cache(
  async (q: string, categorySlug: string, page: number, pageSize: number) =>
    loadSearchAll(q, { categorySlug: categorySlug || null, page, pageSize }),
  ["search-all-v1"],
  { revalidate: SEARCH_REVALIDATE_SECONDS, tags: [CATALOG_CACHE_TAG] },
);

export async function searchAll(
  q: string,
  options?: { categorySlug?: string | null; page?: number; pageSize?: number },
): Promise<SearchAllResult> {
  const term = q.trim();
  if (!term) return loadSearchAll(q, options);
  const pageSize = Number.isFinite(options?.pageSize)
    ? Math.max(1, Math.floor(options?.pageSize ?? SEARCH_RESULT_LIMIT))
    : SEARCH_RESULT_LIMIT;
  const page = Number.isFinite(options?.page) ? Math.max(1, Math.floor(options?.page ?? 1)) : 1;
  const categorySlug = options?.categorySlug?.trim().toLowerCase() ?? "";
  return searchAllCached(term, categorySlug, page, pageSize);
}

// =================================================================
// QUERY: najnowsze odcinki z kazdego show (do sekcji Formaty)
// One full episode read per show. Cached so the home page and /formaty
// share a single scan per hour instead of repeating it on every render.
// =================================================================
async function loadLatestPerShow(limit = 3): Promise<{ show: Show; items: Item[]; totalCount: number; latestDate: string | null }[]> {
  const shows = await getAllShows();
  const results: { show: Show; items: Item[]; totalCount: number; latestDate: string | null }[] = [];

  for (const show of shows) {
    const allItems = await getItemsByShowSlug(show.slug, 999);
    if (allItems.length > 0) {
      results.push({
        show,
        items: allItems.slice(0, limit),
        totalCount: allItems.length,
        latestDate: allItems[0]?.published_at ?? null,
      });
    }
  }

  results.sort((a, b) => {
    if (!a.latestDate) return 1;
    if (!b.latestDate) return -1;
    return new Date(b.latestDate).getTime() - new Date(a.latestDate).getTime();
  });

  return results;
}

const latestPerShowCached = unstable_cache(
  async (limit: number) => loadLatestPerShow(limit),
  ["latest-per-show-v1"],
  { revalidate: PUBLIC_REVALIDATE_SECONDS, tags: [CATALOG_CACHE_TAG] },
);

export async function getLatestPerShow(limit = 3): Promise<{ show: Show; items: Item[]; totalCount: number; latestDate: string | null }[]> {
  const size = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 3;
  return latestPerShowCached(size);
}

// `people!events_person_id_fkey` is the legacy headliner. `event_people` is the
// full bill. PostgREST sees both as relationships to `people`, so an
// unqualified `people` embed is ambiguous.
const UPCOMING_EVENT_COLUMNS =
  "id, person_id, title, starts_at, city, venue, venue_address, price_from, currency, status, ticket_url, ticket_provider, external_id, image_url, people!events_person_id_fkey!inner(name, slug, photo_url), event_people(person_id, people(name, slug, photo_url)), event_ticket_links(ticket_url, ticket_provider, external_id, is_primary)";

const BILLED_EVENT_STAMPS =
  "id, starts_at, event_people!inner(person_id)";

const FACET_SCAN_CAP = 50;

export type TrasyListing = {
  events: TourEvent[];
  total: number;
  catalogTotal: number;
  facets: EventFacets;
  /** Profiles with an upcoming date in this city, across every page of the catalog. */
  performers: CityPerformerLink[];
  ok: boolean;
};

const EMPTY_FACETS: EventFacets = { people: [], cities: [] };

type UpcomingFilterQuery = {
  gte: (column: string, value: string) => UpcomingFilterQuery;
  lt: (column: string, value: string) => UpcomingFilterQuery;
  in: (column: string, values: readonly string[]) => UpcomingFilterQuery;
  eq: (column: string, value: string) => UpcomingFilterQuery;
};

function applyUpcomingFilters<Q>(query: Q, filters: TrasyFilters, now: Date): Q {
  const bounds = upcomingBounds(filters, now);
  let next = query as unknown as UpcomingFilterQuery;
  next = next.gte("starts_at", bounds.start.toISOString()).in("status", bounds.statuses);
  if (bounds.end) next = next.lt("starts_at", bounds.end.toISOString());
  if (filters.miasto) next = next.eq("city", filters.miasto);
  if (filters.osoba) next = next.eq("people.slug", filters.osoba);
  return next as unknown as Q;
}

type FacetRow = {
  person_id?: number | null;
  city: string | null;
  people: EventRow["people"];
  event_people?: EventRow["event_people"];
};

function rowToFacetSource(row: FacetRow): EventFacetSource | null {
  const roster = peopleFromEventRow(row).filter((person) => person.slug && person.name);
  const person = roster[0];
  if (!person) return null;
  return {
    city: row.city?.trim() ?? "",
    person: { slug: person.slug, name: person.name },
    people: roster.map((billed) => ({ slug: billed.slug, name: billed.name })),
  };
}

type EventStamp = { id: number; starts_at: string };

function soonestById<T extends EventStamp>(rows: readonly T[], limit: number): T[] {
  const byId = new Map<number, T>();
  for (const row of rows) {
    if (typeof row.id !== "number" || byId.has(row.id)) continue;
    byId.set(row.id, row);
  }
  return [...byId.values()]
    .sort((a, b) => {
      const delta = new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime();
      return delta !== 0 ? delta : a.id - b.id;
    })
    .slice(0, Math.max(0, limit));
}

async function eventRowsByIds(ids: readonly number[]): Promise<EventRow[] | null> {
  if (ids.length === 0) return [];
  const { data, error } = await supabase.from("events").select(UPCOMING_EVENT_COLUMNS).in("id", ids);
  if (error || !data) {
    console.error("Błąd pobierania tras:", error);
    return null;
  }
  return data as unknown as EventRow[];
}

function rowsToTourEvents(rows: EventRow[]): TourEvent[] {
  return rows.flatMap((row) => {
    const event = toTourEvent(row);
    return event ? [event] : [];
  });
}

// Loads every row matching the SQL filters, then collapses joint bills.
// Paging happens after the merge so PAGE_SIZE counts shows, not person-rows,
// and a pair cannot be split across two pages.
async function scanUpcomingEvents(filters: TrasyFilters, now: Date): Promise<TourEvent[] | null> {
  const collected: TourEvent[] = [];
  for (let page = 0; page < FACET_SCAN_CAP; page += 1) {
    const offset = page * FACET_PAGE;
    const { data, error } = await applyUpcomingFilters(
      supabase.from("events").select(UPCOMING_EVENT_COLUMNS),
      filters,
      now,
    )
      .order("starts_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + FACET_PAGE - 1);
    if (error || !data) {
      console.error("Błąd pobierania tras:", error);
      return null;
    }
    const rows = data as unknown as EventRow[];
    collected.push(...rowsToTourEvents(rows));
    if (rows.length < FACET_PAGE) return mergeTourEvents(collected);
  }
  console.error("Błąd pobierania tras: za dużo terminów do filtrów");
  return null;
}

async function withCoPerformers(seeds: TourEvent[], now: Date): Promise<TourEvent[]> {
  if (seeds.length === 0) return [];
  const urls = new Set<string>();
  for (const event of seeds) {
    const raw = event.source_ticket_url?.trim() || event.ticket_url.trim();
    if (raw) urls.add(raw);
  }
  if (urls.size === 0) return mergeTourEvents(seeds);

  const { data, error } = await supabase
    .from("events")
    .select(UPCOMING_EVENT_COLUMNS)
    .in("ticket_url", [...urls])
    .gte("starts_at", now.toISOString())
    .in("status", [...LISTED_EVENT_STATUSES]);

  if (error || !data) {
    console.error("Błąd pobierania wspólnych występów:", error);
    return mergeTourEvents(seeds);
  }

  const related = rowsToTourEvents(data as unknown as EventRow[]);
  const keys = new Set(seeds.map((event) => occurrenceKey(event)));
  return mergeTourEvents([...seeds, ...related]).filter((event) => keys.has(occurrenceKey(event)));
}

async function listUpcomingFacets(now: Date): Promise<EventFacets | null> {
  const sources: EventFacetSource[] = [];
  for (let page = 0; page < FACET_SCAN_CAP; page += 1) {
    const offset = page * FACET_PAGE;
    const { data, error } = await applyUpcomingFilters(
      supabase
        .from("events")
        .select(
          "person_id, city, people!events_person_id_fkey!inner(name, slug), event_people(person_id, people(name, slug))",
        ),
      { osoba: "", miasto: "", od: "", doDnia: "", bilety: "" },
      now,
    )
      .order("id", { ascending: true })
      .range(offset, offset + FACET_PAGE - 1);
    if (error || !data) {
      console.error("Błąd pobierania tras:", error);
      return null;
    }
    const rows = data as unknown as FacetRow[];
    for (const row of rows) {
      const source = rowToFacetSource(row);
      if (source) sources.push(source);
    }
    if (rows.length < FACET_PAGE) return eventFacets(sources);
  }
  console.error("Błąd pobierania tras: za dużo terminów do filtrów");
  return null;
}

// Nadchodzące trasy. The query keeps on_sale / sold_out and a future starts_at.
// Leaf pages may also read past public rows; this listing does not.
// City, date, and status stay in the query. The person filter runs after the
// merge: a joint bill must still list every comedian when only one of them
// was selected. Totals count merged shows (see pageMergedEvents).
export async function getTrasyListing(
  filters: TrasyFilters,
  page: number,
  pageSize: number,
  now = new Date(),
  options?: { nationalCatalog?: boolean },
): Promise<TrasyListing> {
  const fresh = (options as { fresh?: boolean } | undefined)?.fresh === true;
  if (!fresh) {
    const bucket = Math.floor(now.getTime() / TRASY_BUCKET_MS);
    const key = JSON.stringify({
      filters,
      page,
      pageSize,
      bucket,
      national: options?.nationalCatalog !== false,
    });
    try {
      return await trasyListingCached(key);
    } catch (error) {
      console.error("Błąd pobierania tras:", error);
      return { events: [], total: 0, catalogTotal: 0, facets: EMPTY_FACETS, performers: [], ok: false };
    }
  }

  const openFilters: TrasyFilters = { osoba: "", miasto: "", od: "", doDnia: "", bilety: "" };
  const sqlFilters: TrasyFilters = { ...filters, osoba: "" };
  const catalogSameScan = !hasActiveTrasyFilters(sqlFilters);
  const skipNational = options?.nationalCatalog === false;
  // The directory is everyone upcoming in the city, not the current page and
  // not the calendar's date, ticket, or person filter. An unfiltered city
  // query is already that scan.
  const cityPeopleFilters: TrasyFilters | null = filters.miasto
    ? { osoba: "", miasto: filters.miasto, od: "", doDnia: "", bilety: "" }
    : null;
  const cityPeopleSameScan =
    cityPeopleFilters != null &&
    sqlFilters.miasto === cityPeopleFilters.miasto &&
    sqlFilters.od === "" &&
    sqlFilters.doDnia === "" &&
    sqlFilters.bilety === "";

  const [scanned, facets, catalogScanned, cityPeopleScanned] = await Promise.all([
    scanUpcomingEvents(sqlFilters, now),
    listUpcomingFacets(now),
    !skipNational && hasActiveTrasyFilters(filters) && !catalogSameScan
      ? scanUpcomingEvents(openFilters, now)
      : Promise.resolve(undefined),
    cityPeopleFilters && !cityPeopleSameScan
      ? scanUpcomingEvents(cityPeopleFilters, now)
      : Promise.resolve(undefined),
  ]);

  if (
    !scanned ||
    !facets ||
    (!skipNational && hasActiveTrasyFilters(filters) && !catalogSameScan && catalogScanned == null)
  ) {
    throw new Error("trasy listing");
  }

  const merged = filters.osoba
    ? scanned.filter((event) => eventPeople(event).some((person) => person.slug === filters.osoba))
    : scanned;
  const listing = pageMergedEvents(merged, page, pageSize);
  const catalogTotal = skipNational ? merged.length : catalogSameScan ? scanned.length : catalogScanned!.length;
  const peopleSource = !cityPeopleFilters ? [] : cityPeopleSameScan ? scanned : (cityPeopleScanned ?? []);
  const performers = cityPerformerLinks(peopleSource);

  return {
    events: listing.events,
    total: listing.total,
    catalogTotal,
    facets,
    performers,
    ok: true,
  };
}

const TRASY_BUCKET_MS = SCHEDULE_REVALIDATE_SECONDS * 1000;

const trasyListingCached = unstable_cache(
  async (key: string) => {
    const input = JSON.parse(key) as {
      filters: TrasyFilters;
      page: number;
      pageSize: number;
      bucket: number;
      national: boolean;
    };
    return getTrasyListing(input.filters, input.page, input.pageSize, new Date(input.bucket * TRASY_BUCKET_MS), {
      nationalCatalog: input.national,
      fresh: true,
    } as { nationalCatalog?: boolean });
  },
  ["trasy-listing-v1"],
  { revalidate: SCHEDULE_REVALIDATE_SECONDS, tags: [CATALOG_CACHE_TAG] },
);

/** Bucket shared with `getTrasyListing`, so a landing and its metadata hit one cache entry. */
export function trasyListingBucket(now: Date): number {
  return Math.floor(now.getTime() / TRASY_BUCKET_MS);
}

/**
 * First page of one city with no person, date, or ticket filter.
 * `cache` dedupes generateMetadata and the page in the same request.
 * Filtered and later pages keep their own query; the description still reads this.
 */
export const getCityCalendarListing = cache(async (cityName: string, bucket: number): Promise<TrasyListing> => {
  return getTrasyListing(
    { osoba: "", miasto: cityName, od: "", doDnia: "", bilety: "" },
    1,
    PUBLIC_LISTING_PAGE_SIZE,
    new Date(bucket * TRASY_BUCKET_MS),
    { nationalCatalog: false },
  );
});

export type PublicEventResult = {
  event: TourEvent;
  canonicalId: number;
};

/** One public show. Upcoming duplicate rows collapse to the smallest id. Past rows stay as stored. */
async function loadPublicEventById(id: number, now = new Date()): Promise<PublicEventResult | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const { data, error } = await supabase.from("events").select(UPCOMING_EVENT_COLUMNS).eq("id", id).maybeSingle();
  if (error || !data) {
    if (error) console.error("Błąd pobierania występu:", error);
    return null;
  }
  const event = toTourEvent(data as unknown as EventRow);
  if (!event) return null;
  const starts = new Date(event.starts_at).getTime();
  if (Number.isNaN(starts) || starts <= now.getTime()) {
    return { event, canonicalId: event.id };
  }
  try {
    const merged = await withCoPerformers([event], now);
    const canonical = merged[0] ?? event;
    return { event: canonical, canonicalId: canonical.id };
  } catch (err) {
    console.error("Błąd pobierania występu:", err);
    return { event, canonicalId: event.id };
  }
}

export const getPublicEventById = cache(loadPublicEventById);

/** Merged upcoming shows for the sitemap. Past dates are omitted. */
export async function getSitemapEventIds(now = new Date()): Promise<number[]> {
  try {
    const events = await scanUpcomingEvents({ osoba: "", miasto: "", od: "", doDnia: "", bilety: "" }, now);
    if (!events) return [];
    return events.map((event) => event.id);
  } catch (err) {
    console.error("Błąd pobierania występów do sitemapy:", err);
    return [];
  }
}

export type WeekendRangeListing = {
  ok: boolean;
  events: TourEvent[];
};

// Public shows in one city between two instants, including ones that already
// started. The weekend page uses Friday 00:00 as the lower bound so a Saturday
// still lists Friday. Statuses match the calendar: on_sale and sold_out.
async function scanListedEventsInRange(cityName: string, startIso: string, endIso: string): Promise<TourEvent[] | null> {
  const collected: TourEvent[] = [];
  for (let page = 0; page < FACET_SCAN_CAP; page += 1) {
    const offset = page * FACET_PAGE;
    const { data, error } = await supabase
      .from("events")
      .select(UPCOMING_EVENT_COLUMNS)
      .eq("city", cityName)
      .gte("starts_at", startIso)
      .lt("starts_at", endIso)
      .in("status", [...LISTED_EVENT_STATUSES])
      .order("starts_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + FACET_PAGE - 1);
    if (error || !data) {
      console.error("Błąd pobierania weekendu:", error);
      return null;
    }
    const rows = data as unknown as EventRow[];
    collected.push(...rowsToTourEvents(rows));
    if (rows.length < FACET_PAGE) return mergeTourEvents(collected);
  }
  console.error("Błąd pobierania weekendu: za dużo terminów");
  return null;
}

const cityWeekendEventsCached = unstable_cache(
  async (cityName: string, startIso: string, endIso: string) => {
    const events = await scanListedEventsInRange(cityName, startIso, endIso);
    if (!events) throw new Error("weekend listing");
    return events;
  },
  ["weekend-city-range-v1"],
  { revalidate: SCHEDULE_REVALIDATE_SECONDS, tags: [CATALOG_CACHE_TAG] },
);

/** One city's public shows from Friday 00:00 through the horizon. `cache` dedupes metadata and the page. */
export const getCityWeekendEvents = cache(
  async (cityName: string, startIso: string, endIso: string): Promise<WeekendRangeListing> => {
    try {
      const events = await cityWeekendEventsCached(cityName, startIso, endIso);
      return { ok: true, events };
    } catch (error) {
      console.error("Błąd pobierania weekendu:", error);
      return { ok: false, events: [] };
    }
  },
);

function positiveIds(values: readonly unknown[]): number[] {
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const value of values) {
    const id = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function listedEventQuery(columns: string, now: Date, limit: number) {
  return supabase
    .from("events")
    .select(columns)
    .gte("starts_at", now.toISOString())
    .in("status", [...LISTED_EVENT_STATUSES])
    .order("starts_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(limit);
}

async function assembleListedRows(
  primaryRows: readonly EventRow[],
  billedStamps: readonly EventStamp[],
  limit: number,
): Promise<EventRow[]> {
  const wanted = soonestById([...primaryRows, ...billedStamps], limit);
  const have = new Map(primaryRows.map((row) => [row.id, row]));
  const missing = wanted.map((row) => row.id).filter((id) => !have.has(id));
  const extras = await eventRowsByIds(missing);
  const fullById = new Map(have);
  if (extras) {
    for (const row of extras) fullById.set(row.id, row);
  }
  return wanted.flatMap((row) => {
    const full = fullById.get(row.id);
    return full ? [full] : [];
  });
}

// Rows whose legacy person_id matches, plus rows where any event_people
// person matches. The second query only asks for ids so the !inner embed
// filter cannot strip co-headliners off the bill; full rows are loaded after.
async function listedRowsForPersonMatch(
  now: Date,
  limit: number,
  match: { personId: number } | { slugs: readonly string[] },
): Promise<EventRow[] | null> {
  const stampLimit = Math.max(0, limit);
  if ("personId" in match) {
    const personId = match.personId;
    const [primaryRes, billedRes] = await Promise.all([
      listedEventQuery(UPCOMING_EVENT_COLUMNS, now, stampLimit).eq("person_id", personId),
      listedEventQuery(BILLED_EVENT_STAMPS, now, stampLimit).eq("event_people.person_id", personId),
    ]);
    if (primaryRes.error && billedRes.error) {
      console.error("Błąd pobierania tras:", primaryRes.error);
      return null;
    }
    if (primaryRes.error) console.error("Błąd pobierania tras:", primaryRes.error);
    if (billedRes.error) console.error("Błąd pobierania tras:", billedRes.error);
    const primaryRows = (primaryRes.data ?? []) as unknown as EventRow[];
    const billedStamps = (billedRes.data ?? []) as unknown as EventStamp[];
    return assembleListedRows(primaryRows, billedStamps, stampLimit);
  }

  const slugs = [...match.slugs];
  const [primaryRes, peopleRes] = await Promise.all([
    listedEventQuery(UPCOMING_EVENT_COLUMNS, now, stampLimit).in("people.slug", slugs),
    supabase.from("people").select("id").in("slug", slugs),
  ]);
  if (peopleRes.error) console.error("Błąd pobierania tras:", peopleRes.error);
  const personIds = positiveIds((peopleRes.data ?? []).map((person) => person.id));
  const billedRes = personIds.length
    ? await listedEventQuery(BILLED_EVENT_STAMPS, now, stampLimit).in("event_people.person_id", personIds)
    : { data: [] as EventStamp[], error: null };
  if (primaryRes.error && billedRes.error) {
    console.error("Błąd pobierania tras:", primaryRes.error);
    return null;
  }
  if (primaryRes.error) console.error("Błąd pobierania tras:", primaryRes.error);
  if (billedRes.error) console.error("Błąd pobierania tras:", billedRes.error);
  const primaryRows = (primaryRes.data ?? []) as unknown as EventRow[];
  const billedStamps = (billedRes.data ?? []) as unknown as EventStamp[];
  return assembleListedRows(primaryRows, billedStamps, stampLimit);
}

// Najbliższe terminy osób z localStorage (parska_fav_persons).
// Anon client: RLS already hides cancelled, unknown, and past rows.
// A show matches when any billed person is favorited (event_people, or the
// legacy person_id when the junction is empty). pickFavoriteUpcomingEvents
// drops anyone the browser did not send. withCoPerformers still joins
// duplicate ticket rows so both names survive until those rows are collapsed.
export async function getUpcomingEventsForPersonSlugs(
  slugs: readonly string[],
  now = new Date(),
): Promise<FavoriteUpcomingEvent[]> {
  const requested = favoritePersonSlugs(slugs);
  if (requested.length === 0) return [];
  const allowed = await canonicalPersonSlugs(requested);

  const rows = await listedRowsForPersonMatch(now, FAVORITE_UPCOMING_SCAN_LIMIT, { slugs: allowed });
  if (!rows) {
    console.error("Błąd pobierania tras ulubionych");
    return [];
  }

  const seeds = rowsToTourEvents(rows);
  const events = await withCoPerformers(seeds, now);

  return pickFavoriteUpcomingEvents(events, allowed, now).map((event) => {
    const roster = eventPeople(event);
    const lead = roster.find((person) => allowed.includes(person.slug)) ?? event.person;
    return {
      id: event.id,
      starts_at: event.starts_at,
      city: event.city,
      status: event.status,
      ticket_url: paidExternalUrl(event.ticket_url) ?? "",
      ticket_provider: event.ticket_provider,
      price_from: event.price_from,
      currency: event.currency,
      person: { name: lead.name, slug: lead.slug },
      people: roster.map((person) => ({ name: person.name, slug: person.slug })),
    };
  });
}

const CITY_UPCOMING_LIMIT = 24;

// Najbliższe terminy w zapisanym mieście, także gdy na scenie nie ma ulubionej osoby.
export async function getUpcomingEventsInCity(
  city: string,
  now = new Date(),
): Promise<FavoriteUpcomingEvent[]> {
  const normalized = normalizeHomeCity(city);
  if (!normalized) return [];

  try {
    const { data, error } = await supabase
      .from("events")
      .select(UPCOMING_EVENT_COLUMNS)
      .gte("starts_at", now.toISOString())
      .in("status", [...LISTED_EVENT_STATUSES])
      .eq("city", normalized)
      .order("starts_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(FAVORITE_UPCOMING_SCAN_LIMIT);
    if (error || !data) {
      console.error("Błąd pobierania tras miasta:", error);
      return [];
    }
    const events = await withCoPerformers(rowsToTourEvents(data as unknown as EventRow[]), now);
    return events.slice(0, CITY_UPCOMING_LIMIT).map((event) => {
      const roster = eventPeople(event);
      const lead = roster[0] ?? event.person;
      return {
        id: event.id,
        starts_at: event.starts_at,
        city: event.city,
        status: event.status,
        ticket_url: paidExternalUrl(event.ticket_url) ?? "",
        ticket_provider: event.ticket_provider,
        price_from: event.price_from,
        currency: event.currency,
        person: { name: lead.name, slug: lead.slug },
        people: roster.map((person) => ({ name: person.name, slug: person.slug })),
      };
    });
  } catch (error) {
    console.error("Błąd pobierania tras miasta:", error);
    return [];
  }
}

// Liczba terminów jednego standupera na przycisk „Trasy (n)”.
// Dopasowanie po person_id albo event_people, potem scalenie wspólnych
// występów (ten sam bilet + godzina to jeden show). Bez facety całego katalogu.
export async function countUpcomingEventsForPerson(
  personId: number,
  now = new Date(),
): Promise<number> {
  if (!Number.isInteger(personId) || personId <= 0) return 0;

  try {
    const rows = await listedRowsForPersonMatch(now, PROFILE_TOUR_COUNT_CAP, { personId });
    if (!rows) {
      console.error("Błąd liczenia trasy profilu");
      return 0;
    }
    return mergeTourEvents(rowsToTourEvents(rows)).length;
  } catch (error) {
    console.error("Błąd liczenia trasy profilu:", error);
    return 0;
  }
}

function upcomingDateFetchLimit(limit: number): number {
  if (!Number.isFinite(limit)) return UPCOMING_DATES_FETCH_LIMIT;
  // The profile asks for the Trasy-count window so „Gra w miastach” is not cut off at the 3-row preview.
  return Math.min(PROFILE_TOUR_COUNT_CAP, Math.max(1, Math.floor(limit)));
}

// Najbliższe terminy jednej osoby do krótkiej listy (profil i strona występu).
// To samo dopasowanie co licznik „Trasy (n)”: person_id albo event_people,
// potem scalenie wspólnego wieczoru. Odwołane odpadają w zapytaniu.
async function listUpcomingDatesForMatch(
  now: Date,
  limit: number,
  match: { personId: number } | { slugs: readonly string[] },
): Promise<TourEvent[]> {
  const rows = await listedRowsForPersonMatch(now, upcomingDateFetchLimit(limit), match);
  if (!rows) {
    console.error("Błąd pobierania terminów");
    return [];
  }
  return mergeTourEvents(rowsToTourEvents(rows));
}

export async function listUpcomingDatesForPerson(
  personId: number,
  now = new Date(),
  limit = UPCOMING_DATES_FETCH_LIMIT,
): Promise<TourEvent[]> {
  if (!Number.isInteger(personId) || personId <= 0) return [];
  try {
    return await listUpcomingDatesForMatch(now, limit, { personId });
  } catch (error) {
    console.error("Błąd pobierania terminów profilu:", error);
    return [];
  }
}

export async function listUpcomingDatesForPersonSlug(
  slug: string,
  now = new Date(),
  limit = UPCOMING_DATES_FETCH_LIMIT,
): Promise<TourEvent[]> {
  const trimmed = slug.trim();
  if (!trimmed) return [];
  try {
    return await listUpcomingDatesForMatch(now, limit, { slugs: [trimmed] });
  } catch (error) {
    console.error("Błąd pobierania terminów występu:", error);
    return [];
  }
}

export async function listUpcomingDatesForPersonSlugs(
  slugs: readonly string[],
  now = new Date(),
  limit = UPCOMING_DATES_FETCH_LIMIT,
): Promise<ReadonlyMap<string, TourEvent[]>> {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const slug of slugs) {
    const trimmed = slug.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
  }
  const pairs = await Promise.all(
    unique.map(async (slug) => [slug, await listUpcomingDatesForPersonSlug(slug, now, limit)] as const),
  );
  return new Map(pairs);
}

export type SpecialPageRecord = {
  id: number;
  slug: string;
  title: string;
  description: string | null;
  url: string;
  thumbnail_url: string | null;
  published_at: string | null;
  duration_seconds: number | null;
  is_paid: boolean;
  show_id: number | null;
  showName: string | null;
  showSlug: string | null;
  people: { name: string; slug: string }[];
  tags: { name: string; slug: string; tag_type: string }[];
};

export type SpecialSlugRow = {
  slug: string;
  published_at: string | null;
  approved_at: string | null;
};

type SpecialTagRow = {
  name?: string;
  slug?: string;
  tag_type?: string;
  people?: { name?: string; slug?: string } | { name?: string; slug?: string }[] | null;
};

function publicContentSlug(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const slug = value.trim().toLowerCase();
  return isPublicContentSlug(slug) ? slug : null;
}

async function specialTopicTagId(): Promise<number | null> {
  const { data, error } = await supabase
    .from("tags")
    .select("id")
    .eq("slug", "special")
    .eq("tag_type", "topic")
    .maybeSingle();
  if (error || !data || typeof data.id !== "number") return null;
  return data.id;
}

function readSpecialTags(value: unknown): {
  people: { name: string; slug: string }[];
  tags: SpecialPageRecord["tags"];
  hasSpecial: boolean;
} {
  const people: { name: string; slug: string }[] = [];
  const tags: SpecialPageRecord["tags"] = [];
  const seenPeople = new Set<string>();
  let hasSpecial = false;
  const links = Array.isArray(value) ? value : [];
  for (const link of links) {
    if (!link || typeof link !== "object") continue;
    const embedded = (link as { tags?: SpecialTagRow | SpecialTagRow[] | null }).tags;
    for (const tag of manyEmbedded(embedded)) {
      if (tag.tag_type === "person") {
        const person = oneEmbedded(tag.people);
        if (!person?.name || !person.slug || seenPeople.has(person.slug)) continue;
        seenPeople.add(person.slug);
        people.push({ name: person.name, slug: person.slug });
        continue;
      }
      if (tag.slug === "special" && tag.tag_type === "topic") hasSpecial = true;
      if (tag.name && tag.slug && tag.tag_type) {
        tags.push({ name: tag.name, slug: tag.slug, tag_type: tag.tag_type });
      }
    }
  }
  return { people, tags, hasSpecial };
}

async function loadSpecialBySlug(slug: string): Promise<SpecialPageRecord | null> {
  const publicSlug = publicContentSlug(slug);
  if (!publicSlug) return null;
  const { data, error } = await supabase
    .from("content_items")
    .select(
      "id, slug, title, description, url, thumbnail_url, published_at, duration_seconds, is_paid, status, merged_into_id, show_id, shows(name, slug), content_tags(tags(name, slug, tag_type, people(name, slug)))",
    )
    .eq("slug", publicSlug)
    .maybeSingle();
  if (error || !data) return null;
  const id = typeof data.id === "number" ? data.id : null;
  if (id == null || id === EXCLUDED_SPECIAL_ITEM_ID) return null;
  if (data.status !== "approved" || data.merged_into_id != null) return null;
  if (typeof data.title !== "string" || typeof data.url !== "string") return null;
  const storedSlug = publicContentSlug(data.slug);
  if (!storedSlug) return null;
  const parsed = readSpecialTags(data.content_tags);
  if (!parsed.hasSpecial) return null;
  const show = oneEmbedded(data.shows as { name?: string; slug?: string } | { name?: string; slug?: string }[] | null);
  return {
    id,
    slug: storedSlug,
    title: data.title,
    description: typeof data.description === "string" ? data.description : null,
    url: data.url,
    thumbnail_url: typeof data.thumbnail_url === "string" ? data.thumbnail_url : null,
    published_at: typeof data.published_at === "string" ? data.published_at : null,
    duration_seconds: typeof data.duration_seconds === "number" ? data.duration_seconds : null,
    is_paid: data.is_paid === true,
    show_id: typeof data.show_id === "number" ? data.show_id : null,
    showName: show?.name || null,
    showSlug: show?.slug || null,
    people: parsed.people,
    tags: parsed.tags,
  };
}

export const getSpecialBySlug = cache(loadSpecialBySlug);

export type PublicSpecial = Item & {
  slug: string;
  viewCount: number | null;
  externalId: string | null;
};

function asViewCount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.floor(value);
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed)) return parsed;
  }
  return null;
}

/** Approved, unmerged specials with a public slug. Paid rows stay. View count may be null. */
async function loadPublicSpecials(): Promise<PublicSpecial[]> {
  const tagId = await specialTopicTagId();
  if (tagId == null) return [];
  const pageSize = 500;
  const raw: Array<ContentItemRow & { view_count?: unknown; external_id?: unknown }> = [];
  for (let from = 0; from < 8000; from += pageSize) {
    const { data, error } = await supabase
      .from("content_items")
      .select(`${ITEM_COLUMNS}, view_count, external_id, content_tags!inner(tag_id)`)
      .eq("content_tags.tag_id", tagId)
      .eq("status", "approved")
      .is("merged_into_id", null)
      .or("content_type.is.null,content_type.neq.short")
      .not("slug", "is", null)
      .neq("id", EXCLUDED_SPECIAL_ITEM_ID)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error || !data) {
      if (error) console.error("Blad specjali:", error.message);
      break;
    }
    for (const row of data as Array<ContentItemRow & { view_count?: unknown; external_id?: unknown; content_tags?: unknown }>) {
      const { content_tags: _tags, ...item } = row;
      raw.push(item);
    }
    if (data.length < pageSize) break;
  }
  const items = await hydrateItems(raw);
  const byId = new Map(raw.map((row) => [row.id, row]));
  const out: PublicSpecial[] = [];
  for (const item of items) {
    const slug = publicContentSlug(item.slug);
    if (!slug || item.categorySlug === "shorts") continue;
    const source = byId.get(item.id);
    out.push({
      ...item,
      slug,
      viewCount: asViewCount(source?.view_count),
      externalId: typeof source?.external_id === "string" ? source.external_id : null,
    });
  }
  return out;
}

export async function getActivePeopleBySlugs(slugs: readonly string[]): Promise<Person[]> {
  const unique = [...new Set(slugs.map((slug) => slug.trim()).filter(Boolean))];
  if (unique.length === 0) return [];
  const { data, error } = await supabase
    .from("people")
    .select("id, name, slug, bio, photo_url, role")
    .eq("is_active", true)
    .in("slug", unique);
  if (error || !data) {
    if (error) console.error("Blad standuperki:", error.message);
    return [];
  }
  return data;
}

const publicSpecialsCached = unstable_cache(loadPublicSpecials, ["public-specials-v1"], {
  revalidate: PUBLIC_REVALIDATE_SECONDS,
  tags: [CATALOG_CACHE_TAG],
});

export async function getPublicSpecials(): Promise<PublicSpecial[]> {
  return publicSpecialsCached();
}

async function loadAllSpecialSlugs(): Promise<SpecialSlugRow[]> {
  const tagId = await specialTopicTagId();
  if (tagId == null) return [];
  const { data, error } = await supabase
    .from("content_items")
    .select("id, slug, published_at, approved_at, content_tags!inner(tag_id)")
    .eq("content_tags.tag_id", tagId)
    .eq("status", "approved")
    .is("merged_into_id", null)
    .not("slug", "is", null)
    .neq("id", EXCLUDED_SPECIAL_ITEM_ID);
  if (error || !data) return [];
  const rows: SpecialSlugRow[] = [];
  const seen = new Set<string>();
  for (const row of data) {
    const slug = publicContentSlug(row.slug);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    rows.push({
      slug,
      published_at: typeof row.published_at === "string" ? row.published_at : null,
      approved_at: typeof row.approved_at === "string" ? row.approved_at : null,
    });
  }
  rows.sort((a, b) => a.slug.localeCompare(b.slug));
  return rows;
}

const allSpecialSlugsCached = unstable_cache(loadAllSpecialSlugs, ["all-special-slugs-v1"], {
  revalidate: PUBLIC_REVALIDATE_SECONDS,
  tags: [CATALOG_CACHE_TAG],
});

export async function getAllSpecialSlugs(): Promise<SpecialSlugRow[]> {
  return allSpecialSlugsCached();
}

export type VideoSitemapSpecial = {
  slug: string;
  title: string;
  description: string | null;
  url: string;
  thumbnailUrl: string | null;
  publishedAt: string | null;
  durationSeconds: number | null;
  isPaid: boolean;
  people: { name: string; slug: string }[];
};

/**
 * Approved, unmerged specials with a public slug. Paid and non-YouTube rows
 * stay in the result; the sitemap builder drops them. The inner alias filters
 * to the special tag without hiding the person tags on the same row.
 */
async function loadVideoSitemapSpecials(): Promise<VideoSitemapSpecial[]> {
  const tagId = await specialTopicTagId();
  if (tagId == null) return [];
  const pageSize = 500;
  const rows: VideoSitemapSpecial[] = [];
  const seen = new Set<string>();
  for (let from = 0; from < 8000; from += pageSize) {
    const { data, error } = await supabase
      .from("content_items")
      .select(
        "id, slug, title, description, url, thumbnail_url, published_at, duration_seconds, is_paid, special_tag:content_tags!inner(tag_id), content_tags(tags(name, slug, tag_type, people(name, slug)))",
      )
      .eq("special_tag.tag_id", tagId)
      .eq("status", "approved")
      .is("merged_into_id", null)
      .not("slug", "is", null)
      .neq("id", EXCLUDED_SPECIAL_ITEM_ID)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error || !data) {
      if (error) console.error("Blad specjali do sitemapy wideo:", error.message);
      break;
    }
    for (const row of data) {
      if (row.id === EXCLUDED_SPECIAL_ITEM_ID) continue;
      const slug = publicContentSlug(row.slug);
      if (!slug || seen.has(slug)) continue;
      if (typeof row.title !== "string" || typeof row.url !== "string") continue;
      seen.add(slug);
      const parsed = readSpecialTags(row.content_tags);
      if (!parsed.hasSpecial) continue;
      rows.push({
        slug,
        title: row.title,
        description: typeof row.description === "string" ? row.description : null,
        url: row.url,
        thumbnailUrl: typeof row.thumbnail_url === "string" ? row.thumbnail_url : null,
        publishedAt: typeof row.published_at === "string" ? row.published_at : null,
        durationSeconds: typeof row.duration_seconds === "number" ? row.duration_seconds : null,
        isPaid: row.is_paid === true,
        people: parsed.people,
      });
    }
    if (data.length < pageSize) break;
  }
  return rows;
}

const videoSitemapSpecialsCached = unstable_cache(loadVideoSitemapSpecials, ["video-sitemap-specials-v1"], {
  revalidate: PUBLIC_REVALIDATE_SECONDS,
  tags: [CATALOG_CACHE_TAG],
});

export async function getVideoSitemapSpecials(): Promise<VideoSitemapSpecial[]> {
  return videoSitemapSpecialsCached();
}

async function idsForTag(tagId: number): Promise<number[]> {
  const { data, error } = await supabase.from("content_tags").select("content_item_id").eq("tag_id", tagId);
  if (error || !data) return [];
  const ids: number[] = [];
  for (const row of data) {
    if (typeof row.content_item_id === "number") ids.push(row.content_item_id);
  }
  return ids;
}

async function loadPublicSpecialsByIds(ids: number[]): Promise<Item[]> {
  const unique = [...new Set(ids)].filter((id) => id !== EXCLUDED_SPECIAL_ITEM_ID);
  if (unique.length === 0) return [];
  const { data, error } = await supabase
    .from("content_items")
    .select(ITEM_COLUMNS)
    .in("id", unique)
    .eq("status", "approved")
    .is("merged_into_id", null)
    .not("slug", "is", null);
  if (error || !data) return [];
  const items = await hydrateItems(data);
  return items.sort((a, b) => (b.published_at ?? "").localeCompare(a.published_at ?? "") || b.id - a.id);
}

/** Other public specials by the same person, or recent ones when nobody is tagged. */
export async function getRelatedSpecials(personSlug: string | null, excludeId: number, limit = 6): Promise<Item[]> {
  const size = Number.isFinite(limit) ? Math.min(12, Math.max(1, Math.floor(limit))) : 6;
  const specialTagId = await specialTopicTagId();
  if (specialTagId == null) return [];
  if (personSlug) {
    const specialIds = new Set(await idsForTag(specialTagId));
    const { data: personTag } = await supabase
      .from("tags")
      .select("id")
      .eq("slug", personSlug)
      .eq("tag_type", "person")
      .maybeSingle();
    if (!personTag || typeof personTag.id !== "number") return [];
    const personIds = await idsForTag(personTag.id);
    const ids = personIds.filter((id) => id !== excludeId && specialIds.has(id));
    const items = await loadPublicSpecialsByIds(ids);
    return items.slice(0, size);
  }
  const { data, error } = await supabase
    .from("content_items")
    .select(`${ITEM_COLUMNS}, content_tags!inner(tag_id)`)
    .eq("content_tags.tag_id", specialTagId)
    .eq("status", "approved")
    .is("merged_into_id", null)
    .not("slug", "is", null)
    .neq("id", EXCLUDED_SPECIAL_ITEM_ID)
    .neq("id", excludeId)
    .order("published_at", { ascending: false })
    .limit(size);
  if (error || !data) return [];
  return hydrateItems(data);
}
