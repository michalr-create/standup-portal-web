import type { Metadata } from "next";
import { notFound } from "next/navigation";
import CategoryListing from "@/app/components/CategoryListing";
import JsonLd from "@/app/components/JsonLd";
import { getCategoryBySlug } from "@/lib/data";
import type { CategoryBrowseSearch } from "@/lib/category-browse";
import { sectionBreadcrumbGraph } from "@/lib/jsonld";
import { contentMetadata } from "@/lib/seo";

export const revalidate = 3600;

export async function kulisyMetadata(page: number): Promise<Metadata> {
  const category = await getCategoryBySlug("kulisy");
  if (!category) notFound();
  return contentMetadata({
    title: "Kulisy stand-upu \u2014 zza kulis",
    description: category.description,
    fallbackDescription: "Vlogi, relacje z wyst\u0119p\u00f3w, zapowiedzi i materia\u0142y zza kulis.",
    pathname: "/kulisy",
    page,
  });
}

export function generateMetadata(): Promise<Metadata> {
  return kulisyMetadata(1);
}

export function KulisyScreen({
  searchParams,
}: {
  searchParams: CategoryBrowseSearch | Promise<CategoryBrowseSearch>;
}) {
  return (
    <>
      <JsonLd data={sectionBreadcrumbGraph("Kulisy", "/kulisy")} />
      <CategoryListing
        slug="kulisy"
        pathname="/kulisy"
        title="Kulisy"
        countWord={{ one: "materia\u0142", few: "materia\u0142y", many: "materia\u0142\u00f3w" }}
        showCategoryBadge={false}
        searchParams={searchParams}
        crumbs={[{ href: "/", label: "Start" }, { label: "Kulisy" }]}
      />
    </>
  );
}

export default function KulisyPage() {
  return <KulisyScreen searchParams={{}} />;
}
