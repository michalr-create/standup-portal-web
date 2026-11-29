import { OpenMicRoute, metadata } from "@/app/open-mic/screen";
import type { OpenMicSearch } from "@/lib/open-mics";

export const dynamic = "force-dynamic";

export { metadata };

type Props = { searchParams: Promise<OpenMicSearch> };

export default async function Page({ searchParams }: Props) {
  return OpenMicRoute(await searchParams);
}
