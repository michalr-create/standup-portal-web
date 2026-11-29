import type { Metadata } from "next";
import { notFound } from "next/navigation";
import CategoryListing from "@/app/components/CategoryListing";
import { getCategoryBySlug } from "@/lib/data";
import type { CategoryBrowseSearch } from "@/lib/category-browse";
import { contentMetadata } from "@/lib/seo";

export const revalidate = 3600;

export async function wywiadyMetadata(page: number): Promise<Metadata> {
  const category = await getCategoryBySlug("wywiady");
  if (!category) notFound();
  return contentMetadata({
    title: "Wywiady stand-up \u2014 rozmowy",
    description: category.description,
    fallbackDescription: "Wywiady ze standuperami w mediach.",
    pathname: "/wywiady",
    page,
  });
}

export function generateMetadata(): Promise<Metadata> {
  return wywiadyMetadata(1);
}

export function WywiadyScreen({
  searchParams,
}: {
  searchParams: CategoryBrowseSearch | Promise<CategoryBrowseSearch>;
}) {
  return (
    <CategoryListing
      slug="wywiady"
      pathname="/wywiady"
      title="Wywiady"
      countWord={{ one: "wywiad", few: "wywiady", many: "wywiad\u00f3w" }}
      showCategoryBadge={false}
      searchParams={searchParams}
    />
  );
}

export default function WywiadyPage() {
  return <WywiadyScreen searchParams={{}} />;
}
