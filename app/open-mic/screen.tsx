import type { Metadata } from "next";
import { permanentRedirect, redirect } from "next/navigation";
import JsonLd from "@/app/components/JsonLd";
import { hasBlankCityParam } from "@/lib/home-city";
import {
  OPEN_MIC_DESCRIPTION,
  OPEN_MIC_FAQS,
  OPEN_MIC_INTRO,
  OPEN_MIC_TITLE,
  openMicCityByName,
} from "@/lib/open-mic-cities";
import { getOpenMicCatalog } from "@/lib/open-mic-data";
import { openMicPageGraph } from "@/lib/open-mic-jsonld";
import { openMicListDescription } from "@/lib/open-mic-copy";
import {
  buildOpenMicView,
  emptyOpenMicFilters,
  openMicFacetRedirect,
  parseOpenMicSearchParams,
  type OpenMicSearch,
} from "@/lib/open-mics";
import { absoluteUrl, contentMetadata } from "@/lib/seo";
import OpenMicScreen from "./OpenMicScreen";

export async function openMicMetadata(): Promise<Metadata> {
  const now = new Date();
  const catalog = await getOpenMicCatalog(now);
  const view = catalog.ok
    ? buildOpenMicView(catalog.cycles, catalog.dates, emptyOpenMicFilters(), now)
    : null;
  return contentMetadata({
    title: OPEN_MIC_TITLE,
    description: view ? openMicListDescription(view.cycles, view.dates, now) : null,
    fallbackDescription: OPEN_MIC_DESCRIPTION,
    pathname: "/open-mic",
  });
}

export const revalidate = 1800;

export default function OpenMicPage() {
  return OpenMicRoute({});
}

export async function OpenMicRoute(raw: OpenMicSearch) {
  const explicitAllCities = hasBlankCityParam(raw);
  const parsed = parseOpenMicSearchParams(raw);
  if (!parsed.filters.dzien && !parsed.filters.jezyk) {
    const landing = openMicCityByName(parsed.filters.miasto);
    if (landing) permanentRedirect(`/open-mic/${landing.slug}`);
  }
  if (parsed.redirectHref) redirect(parsed.redirectHref);

  const now = new Date();
  const catalog = await getOpenMicCatalog(now);
  const view = buildOpenMicView(catalog.cycles, catalog.dates, parsed.filters, now);
  if (catalog.ok) {
    const unknownCity = openMicFacetRedirect(parsed.filters, view.cities);
    if (unknownCity) redirect(unknownCity);
  }

  const pageUrl = absoluteUrl("/open-mic");

  return (
    <>
      <JsonLd
        data={openMicPageGraph({
          pageUrl,
          cycles: view.cycles,
          dates: view.dates,
          now,
          faqs: OPEN_MIC_FAQS,
          breadcrumbs: [
            { name: "Start", url: absoluteUrl("/") },
            { name: "Open mic", url: pageUrl },
          ],
        })}
      />
      <OpenMicScreen
        h1="Open mic stand-up w Polsce"
        intro={OPEN_MIC_INTRO}
        showCityLinks
        breadcrumbs={[
          { name: "Start", href: "/" },
          { name: "Open mic", href: "/open-mic", current: true },
        ]}
        faqs={OPEN_MIC_FAQS}
        showHomeCityRedirect
        filters={parsed.filters}
        explicitAllCities={explicitAllCities}
        catalogOk={catalog.ok}
        view={view}
        now={now}
      />
    </>
  );
}
