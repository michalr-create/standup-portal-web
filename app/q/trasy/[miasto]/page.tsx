import { CityTourScreen, cityTourMetadata } from "@/app/trasy/[miasto]/screen";
import type { TrasySearch } from "@/lib/events";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ miasto: string }>;
  searchParams: Promise<TrasySearch>;
};

export async function generateMetadata({ params, searchParams }: Props) {
  const [{ miasto }, raw] = await Promise.all([params, searchParams]);
  return cityTourMetadata(miasto, raw);
}

export default async function Page({ params, searchParams }: Props) {
  const [{ miasto }, raw] = await Promise.all([params, searchParams]);
  return <CityTourScreen miasto={miasto} raw={raw} />;
}
