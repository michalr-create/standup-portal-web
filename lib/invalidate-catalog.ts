import { revalidateTag } from "next/cache";
import { CATALOG_CACHE_TAG } from "@/lib/cache-policy";

/** Data Cache entries for public listings. Path revalidation alone leaves them. */
export function invalidateCatalogCache() {
  revalidateTag(CATALOG_CACHE_TAG);
}
