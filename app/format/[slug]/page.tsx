import type { Metadata } from "next";
import { getAllShows } from "@/lib/data";
import { FormatScreen, formatMetadata } from "./screen";

export const revalidate = 3600;

export async function generateStaticParams() {
  try {
    const shows = await getAllShows();
    return shows.map((show) => ({ slug: show.slug }));
  } catch {
    return [];
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  return formatMetadata(slug, 1);
}

export default async function FormatPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return FormatScreen({ slug, searchParams: {} });
}
