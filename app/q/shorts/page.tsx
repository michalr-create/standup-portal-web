import { ShortsScreen, shortsMetadata } from "@/app/shorts/screen";
import type { CategoryBrowseSearch } from "@/lib/category-browse";
import { pageFromSearch } from "@/lib/seo";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<CategoryBrowseSearch> };

export async function generateMetadata({ searchParams }: Props) {
  const query = await searchParams;
  return shortsMetadata(pageFromSearch(query.page));
}

export default function Page({ searchParams }: Props) {
  return <ShortsScreen searchParams={searchParams} />;
}
