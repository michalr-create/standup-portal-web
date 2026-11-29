import type { Metadata } from "next";
import { notFound } from "next/navigation";
import CategoryListing from "@/app/components/CategoryListing";
import { getCategoryBySlug } from "@/lib/data";
import type { CategoryBrowseSearch } from "@/lib/category-browse";
import { contentMetadata } from "@/lib/seo";

export const revalidate = 3600;

export async function roastMetadata(page: number): Promise<Metadata> {
  const category = await getCategoryBySlug("roast");
  if (!category) notFound();
  return contentMetadata({
    title: "Roast stand-up \u2014 bitwy i roasty",
    description: category.description,
    fallbackDescription: "Roasty i roast battle'e.",
    pathname: "/roast",
    page,
  });
}

export function generateMetadata(): Promise<Metadata> {
  return roastMetadata(1);
}

export function RoastScreen({
  searchParams,
}: {
  searchParams: CategoryBrowseSearch | Promise<CategoryBrowseSearch>;
}) {
  return (
    <CategoryListing
      slug="roast"
      pathname="/roast"
      title="Roast"
      countWord={{ one: "roast", few: "roasty", many: "roast\u00f3w" }}
      showCategoryBadge={false}
      searchParams={searchParams}
    />
  );
}

export default function RoastPage() {
  return <RoastScreen searchParams={{}} />;
}
