import { FormatScreen, formatMetadata } from "@/app/format/[slug]/screen";
import { pageFromSearch } from "@/lib/seo";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};

export async function generateMetadata({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  return formatMetadata(slug, pageFromSearch(query.page));
}

export default async function Page({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  return FormatScreen({ slug, searchParams: query });
}
