import { StandupScreen, standupMetadata } from "@/app/standup/screen";
import type { CategoryBrowseSearch } from "@/lib/category-browse";
import { pageFromSearch } from "@/lib/seo";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<CategoryBrowseSearch> };

export async function generateMetadata({ searchParams }: Props) {
  const query = await searchParams;
  return standupMetadata(pageFromSearch(query.page));
}

export default function Page({ searchParams }: Props) {
  return <StandupScreen searchParams={searchParams} />;
}
