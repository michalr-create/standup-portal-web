import type { Metadata } from "next";
import { OpenMicRoute, openMicMetadata } from "@/app/open-mic/screen";
import type { OpenMicSearch } from "@/lib/open-mics";

export const dynamic = "force-dynamic";

export function generateMetadata(): Promise<Metadata> {
  return openMicMetadata();
}

type Props = { searchParams: Promise<OpenMicSearch> };

export default async function Page({ searchParams }: Props) {
  return OpenMicRoute(await searchParams);
}
