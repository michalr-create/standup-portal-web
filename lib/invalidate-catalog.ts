import { revalidatePath, revalidateTag } from "next/cache";
import { CATALOG_CACHE_TAG } from "@/lib/cache-policy";
import { SPECJALE_CACHE_TAG } from "@/lib/revalidate-content";

/** Data Cache entries for public listings. Path revalidation alone leaves them. */
export function invalidateCatalogCache() {
  revalidateTag(CATALOG_CACHE_TAG);
}

/**
 * Mark the public ISR pages stale. Regeneration happens on the next visit,
 * not inside the caller. The root layout covers nested routes such as
 * profiles; the sitemap is a metadata route and needs its own path.
 */
export function invalidatePublicCatalog() {
  invalidateCatalogCache();
  revalidateTag(SPECJALE_CACHE_TAG);
  revalidatePath("/", "layout");
  revalidatePath("/", "page");
  revalidatePath("/sitemap.xml");
  revalidatePath("/sitemap-video.xml");
}
