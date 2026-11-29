import type { Metadata } from "next";
import { CITY_LANDINGS } from "@/lib/city-landings";
import { CityTourScreen, cityTourMetadata } from "./screen";

export const revalidate = 1800;

export function generateStaticParams() {
  return CITY_LANDINGS.map((city) => ({ miasto: city.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ miasto: string }>;
}): Promise<Metadata> {
  const { miasto } = await params;
  return cityTourMetadata(miasto, {});
}

export default async function CityTourPage({ params }: { params: Promise<{ miasto: string }> }) {
  const { miasto } = await params;
  return <CityTourScreen miasto={miasto} raw={{}} />;
}
