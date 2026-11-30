import { getVideoSitemapSpecials } from "@/lib/data";
import { buildVideoSitemapEntries, renderVideoSitemap } from "@/lib/video-sitemap";

/**
 * Same hour as /sitemap.xml. The specials query sits on the catalog cache tag,
 * so a request does not scan the database again while that entry is warm.
 */
export const dynamic = "force-static";
export const revalidate = 3600;

export async function GET(): Promise<Response> {
  const rows = await getVideoSitemapSpecials();
  const xml = renderVideoSitemap(buildVideoSitemapEntries(rows));
  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
    },
  });
}
