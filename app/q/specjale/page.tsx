import { SpecjaleScreen, specjaleMetadata } from "@/app/specjale/screen";
import type { CategoryBrowseSearch } from "@/lib/category-browse";
import { pageFromSearch } from "@/lib/seo";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<CategoryBrowseSearch> };

export async function generateMetadata({ searchParams }: Props) {
  const query = await searchParams;
  return specjaleMetadata(pageFromSearch(query.page));
}

export default function Page({ searchParams }: Props) {
  return <SpecjaleScreen searchParams={searchParams} />;
}
