import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { getAllShows, getShowBySlug, getShowEpisodesPage } from "@/lib/data";
import { showAliasTarget } from "@/lib/slug-alias-lookup";
import { slugRedirectPath } from "@/lib/slug-redirect";
import {
  applyFormatEpisodeCount,
  contentMetadata,
  FORMAT_EPISODE_COUNT_TOKEN,
  withSeoCopyOverride,
} from "@/lib/seo";
import JsonLd from "@/app/components/JsonLd";
import { formatPageGraph } from "@/lib/jsonld";
import ProgramCatalog from "@/app/components/ProgramCatalog";
import HeartButton from "@/app/components/HeartButton";
import Pager from "@/app/components/Pager";
import {
  PUBLIC_LISTING_PAGE_SIZE,
  clampListingPage,
  listingPageHref,
  parseListingPage,
} from "@/lib/category-browse";
import { listingCountLabel } from "@/lib/listing-count";

export const revalidate = 3600;

export async function generateStaticParams() {
  try {
    const shows = await getAllShows();
    return shows.map((show) => ({ slug: show.slug }));
  } catch {
    return [];
  }
}

const ODCINEK = { one: "odcinek", few: "odcinki", many: "odcink\u00f3w" };

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--coral)]";

type Props = {
  params: Promise<{ slug: string }>;
};

type FormatSearch = { page?: string | string[] };

async function redirectLegacyShow(slug: string, page: number): Promise<void> {
  const path = slugRedirectPath("format", slug, await showAliasTarget(slug), page);
  if (path) permanentRedirect(path);
}

export async function formatMetadata(slug: string, page: number): Promise<Metadata> {
  const show = await getShowBySlug(slug);
  if (!show) {
    await redirectLegacyShow(slug, page);
    notFound();
  }
  const copy = withSeoCopyOverride(
    `/format/${show.slug}`,
    `${show.name} \u2014 odcinki, goście`,
    show.description,
  );
  let description = copy.description;
  if (typeof description === "string" && description.includes(FORMAT_EPISODE_COUNT_TOKEN)) {
    const safePage = Number.isFinite(page) && page > 1 ? Math.floor(page) : 1;
    let total: number | null = null;
    try {
      const episodes = await getShowEpisodesPage(
        show.slug,
        PUBLIC_LISTING_PAGE_SIZE,
        (safePage - 1) * PUBLIC_LISTING_PAGE_SIZE,
      );
      total = episodes.total;
    } catch {
      total = null;
    }
    description = applyFormatEpisodeCount(description, total);
  }
  return contentMetadata({
    title: copy.title,
    description,
    fallbackDescription: `Wszystkie odcinki formatu ${show.name} w jednym miejscu \u2014 polski stand-up z gośćmi.`,
    pathname: `/format/${show.slug}`,
    page,
    preserveDescription: copy.preserveDescription,
  });
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  return formatMetadata(slug, 1);
}

export default async function FormatPage({ params }: Props) {
  const { slug } = await params;
  return FormatScreen({ slug, searchParams: {} });
}

export async function FormatScreen({
  slug,
  searchParams,
}: {
  slug: string;
  searchParams: FormatSearch;
}) {
  const pathname = "/format/" + slug;
  const parsed = parseListingPage(searchParams.page, pathname);
  if (parsed.redirectHref) {
    const legacy = slugRedirectPath("format", slug, await showAliasTarget(slug), parsed.page);
    if (legacy) permanentRedirect(legacy);
    redirect(parsed.redirectHref);
  }

  const [show, episodes] = await Promise.all([
    getShowBySlug(slug),
    getShowEpisodesPage(slug, PUBLIC_LISTING_PAGE_SIZE, (parsed.page - 1) * PUBLIC_LISTING_PAGE_SIZE),
  ]);

  if (!show) await redirectLegacyShow(slug, parsed.page);
  if (!show) notFound();

  const clamped = clampListingPage(parsed.page, episodes.total, PUBLIC_LISTING_PAGE_SIZE);
  if (clamped.page !== parsed.page) redirect(listingPageHref(pathname, clamped.page));

  const formatName = show.name.trim();

  return (
    <>
      <JsonLd data={formatPageGraph({ name: formatName, slug: show.slug })} />
      <div className="band">
        <div className="max-w-6xl mx-auto">
          <nav
            aria-label="Okruszki"
            className="mono mb-5 text-xs uppercase"
            style={{ color: "var(--paper-mute)", letterSpacing: ".16em" }}
          >
            <Link href="/" className={`hover:text-white ${focusRing}`}>
              Start
            </Link>
            <span aria-hidden="true">{" / "}</span>
            <Link href="/formaty" className={`hover:text-white ${focusRing}`}>
              Formaty
            </Link>
            <span aria-hidden="true">{" / "}</span>
            <span aria-current="page" style={{ color: "var(--paper-dim)" }}>
              {formatName}
            </span>
          </nav>
          <header className="mb-8">
            <div className="flex items-center gap-3 flex-wrap mb-2">
              <h1 className="font-black m-0 leading-none" style={{ fontSize: "clamp(28px, 4vw, 40px)", letterSpacing: "-.025em" }}>
                {show.name}<span className="dot-accent">.</span>
              </h1>
              <HeartButton type="show" slug={show.slug} />
            </div>
            {show.description && (
              <p className="max-w-2xl" style={{ color: "var(--paper-dim)", fontSize: "17px", lineHeight: "1.55" }}>
                {show.description}
              </p>
            )}
            <div className="flex gap-3 mt-4 flex-wrap">
              {show.youtube_channel_url && (
                <Link href={show.youtube_channel_url} target="_blank" rel="noopener noreferrer" className="chip">
                  YouTube
                </Link>
              )}
              {show.spotify_show_url && (
                <Link href={show.spotify_show_url} target="_blank" rel="noopener noreferrer" className="chip">
                  Spotify
                </Link>
              )}
              {show.apple_podcasts_url && (
                <Link href={show.apple_podcasts_url} target="_blank" rel="noopener noreferrer" className="chip">
                  Apple Podcasts
                </Link>
              )}
              {show.website_url && (
                <Link href={show.website_url} target="_blank" rel="noopener noreferrer" className="chip">
                  Strona
                </Link>
              )}
            </div>
          </header>
          <div className="mb-5 flex items-center justify-between gap-3">
            <span
              className="mono text-xs uppercase"
              style={{ color: "var(--paper-mute)", letterSpacing: ".16em", minWidth: 0, flex: "1 1 auto" }}
            >
              {listingCountLabel({
                catalogTotal: episodes.total,
                shown: episodes.items.length,
                inView: episodes.items.length,
                word: ODCINEK,
                filtered: false,
                server: true,
              })}
            </span>
          </div>
          <ProgramCatalog items={episodes.items} />
          <Pager
            page={parsed.page}
            total={episodes.total}
            pageSize={PUBLIC_LISTING_PAGE_SIZE}
            hrefForPage={(page) => listingPageHref(`/format/${show.slug}`, page)}
          />
        </div>
      </div>
    </>
  );
}
