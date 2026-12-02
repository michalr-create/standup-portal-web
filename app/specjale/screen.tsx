import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { redirect } from "next/navigation";
import Breadcrumbs from "@/app/components/Breadcrumbs";
import JsonLd from "@/app/components/JsonLd";
import { sectionBreadcrumbGraph } from "@/lib/jsonld";
import { contentMetadata } from "@/lib/seo";
import { getTagBrowse } from "@/lib/data";
import FilterableItemsBrowser from "@/app/components/FilterableItemsBrowser";
import Pager from "@/app/components/Pager";
import {
  PUBLIC_LISTING_PAGE_SIZE,
  browsePageHref,
  categoryBrowseHref,
  listingClampHref,
  parseCategoryBrowseSearchParams,
  unknownFacetPersonHref,
  type CategoryBrowseSearch,
} from "@/lib/category-browse";
import { SPECJALE_CACHE_TAG } from "@/lib/revalidate-content";

export const revalidate = 3600;

const PATHNAME = "/specjale";
const DEFINING_TAG = "special";

const getSpecialsBrowse = unstable_cache(
  (offset: number, personSlug: string, tagSlug: string, search: string) =>
    getTagBrowse(DEFINING_TAG, {
      limit: PUBLIC_LISTING_PAGE_SIZE,
      offset,
      personSlug,
      tagSlug,
      search,
    }),
  ["specjale", "browse", String(PUBLIC_LISTING_PAGE_SIZE)],
  { revalidate: 3600, tags: [SPECJALE_CACHE_TAG] },
);

function withoutDefiningTag(params: CategoryBrowseSearch): { search: CategoryBrowseSearch; dropped: boolean } {
  const raw = Array.isArray(params.tag) ? params.tag[0] : params.tag;
  if (raw == null || raw.trim().toLowerCase() !== DEFINING_TAG) return { search: params, dropped: false };
  const { tag: _tag, ...rest } = params;
  return { search: rest, dropped: true };
}

export async function specjaleMetadata(page: number): Promise<Metadata> {
  return contentMetadata({
    title: "Specjale stand-up \u2014 pe\u0142ne programy",
    description: "Tu znajdziesz pełne programy polskiego stand-upu. Od razu możesz wejść w nowości z 2026 albo w najchętniej oglądane.",
    fallbackDescription: "Tu znajdziesz pełne programy polskiego stand-upu. Od razu możesz wejść w nowości z 2026 albo w najchętniej oglądane.",
    pathname: PATHNAME,
    page,
  });
}

export function generateMetadata(): Promise<Metadata> {
  return specjaleMetadata(1);
}

export default function SpecjalePage() {
  return <SpecjaleScreen searchParams={{}} />;
}

export async function SpecjaleScreen({
  searchParams,
}: {
  searchParams: CategoryBrowseSearch | Promise<CategoryBrowseSearch>;
}) {
  const incoming = await searchParams;
  const { search, dropped } = withoutDefiningTag(incoming);
  const parsed = parseCategoryBrowseSearchParams(search, PATHNAME);
  if (parsed.redirectHref || dropped) {
    redirect(parsed.redirectHref ?? categoryBrowseHref(PATHNAME, parsed));
  }

  const browse = await getSpecialsBrowse(
    (parsed.page - 1) * PUBLIC_LISTING_PAGE_SIZE,
    parsed.osoba,
    parsed.tag,
    parsed.q,
  );

  const unknownPerson = unknownFacetPersonHref(PATHNAME, parsed, browse.people);
  if (unknownPerson) redirect(unknownPerson);

  const clamped = listingClampHref(PATHNAME, parsed, browse.total, PUBLIC_LISTING_PAGE_SIZE);
  if (clamped) redirect(clamped);

  const hrefForPage = (page: number) => browsePageHref(PATHNAME, parsed, page);

  return (
    <>
      <JsonLd data={sectionBreadcrumbGraph("Specjale", "/specjale")} />
      <div className="band">
      <div className="max-w-6xl mx-auto">
        <Breadcrumbs crumbs={[{ href: "/", label: "Start" }, { label: "Specjale" }]} />
        <header className="mb-8">
          <h1 className="font-black m-0 leading-none" style={{ fontSize: "clamp(32px, 4vw, 44px)", letterSpacing: "-.025em" }}>
            Specjale<span className="dot-accent">.</span>
          </h1>
          <p className="mt-2" style={{ color: "var(--paper-dim)", fontSize: "17px" }}>
            {"Pe\u0142nometra\u017cowe programy stand-upowe."}
          </p>
          <p className="mt-3 text-sm" style={{ color: "var(--paper-dim)" }}>
            <a
              href="/specjale/2026"
              className="underline decoration-[var(--line-2)] underline-offset-4 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--coral)]"
            >
              Osobno zebraliśmy programy z 2026 roku
            </a>
            {" · "}
            <a
              href="/specjale/najlepsze"
              className="underline decoration-[var(--line-2)] underline-offset-4 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--coral)]"
            >
              Najchętniej oglądane
            </a>
            {" · "}
            <a
              href="/standuperki"
              className="underline decoration-[var(--line-2)] underline-offset-4 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--coral)]"
            >
              Standuperki
            </a>
          </p>
        </header>
        <FilterableItemsBrowser
          items={browse.items}
          countWord={{ one: "specjal", few: "specjale", many: "specjali" }}
          catalogTotal={browse.total}
          hiddenTagSlugs={[DEFINING_TAG]}
          serverFilters={{
            pathname: PATHNAME,
            personSlug: parsed.osoba,
            tagSlug: parsed.tag,
            search: parsed.q,
            people: browse.people,
            tags: browse.tags,
          }}
        />
        <Pager
          page={parsed.page}
          total={browse.total}
          pageSize={PUBLIC_LISTING_PAGE_SIZE}
          hrefForPage={hrefForPage}
        />
      </div>
      </div>
    </>
  );
}
