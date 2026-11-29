import { RankingiScreen } from "@/app/rankingi/screen";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <RankingiScreen searchParams={searchParams} />;
}
