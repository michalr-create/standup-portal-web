import { RankingiScreen, metadata } from "@/app/rankingi/screen";

export const dynamic = "force-dynamic";

export { metadata };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function Page({ searchParams }: Props) {
  return <RankingiScreen searchParams={searchParams} />;
}
