import type { Metadata } from "next";
import { notFound } from "next/navigation";
import CategoryListing from "@/app/components/CategoryListing";
import { getCategoryBySlug } from "@/lib/data";
import type { CategoryBrowseSearch } from "@/lib/category-browse";
import { contentMetadata } from "@/lib/seo";

export const revalidate = 3600;

export async function shortsMetadata(page: number): Promise<Metadata> {
  const category = await getCategoryBySlug("shorts");
  if (!category) notFound();
  return contentMetadata({
    title: "Shorts stand-up \u2014 kr\u00f3tkie klipy",
    description: category.description,
    fallbackDescription: "Kr\u00f3tkie klipy i shorty stand-upowe.",
    pathname: "/shorts",
    page,
  });
}

export function generateMetadata(): Promise<Metadata> {
  return shortsMetadata(1);
}

export function ShortsScreen({
  searchParams,
}: {
  searchParams: CategoryBrowseSearch | Promise<CategoryBrowseSearch>;
}) {
  return (
    <CategoryListing
      slug="shorts"
      pathname="/shorts"
      title="Shorts"
      countWord={{ one: "kr\u00f3tki klip", few: "kr\u00f3tkie klipy", many: "kr\u00f3tkich klip\u00f3w" }}
      variant="shorts"
      showCategoryBadge={false}
      searchParams={searchParams}
    />
  );
}

export default function ShortsPage() {
  return <ShortsScreen searchParams={{}} />;
}
