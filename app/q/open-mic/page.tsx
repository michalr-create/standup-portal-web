import { OpenMicRoute } from "@/app/open-mic/screen";
import type { OpenMicSearch } from "@/lib/open-mics";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<OpenMicSearch> };

export default async function Page({ searchParams }: Props) {
  return OpenMicRoute(await searchParams);
}
