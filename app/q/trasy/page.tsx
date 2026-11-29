import { TrasyScreen, trasyMetadata } from "@/app/trasy/screen";
import type { TrasySearch } from "@/lib/events";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<TrasySearch> };

export async function generateMetadata({ searchParams }: Props) {
  return trasyMetadata(await searchParams);
}

export default async function Page({ searchParams }: Props) {
  return <TrasyScreen raw={await searchParams} />;
}
