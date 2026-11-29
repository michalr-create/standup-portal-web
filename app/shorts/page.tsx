import type { Metadata } from "next";
import { ShortsScreen, shortsMetadata } from "./screen";

export const revalidate = 3600;

export function generateMetadata(): Promise<Metadata> {
  return shortsMetadata(1);
}

export default function ShortsPage() {
  return <ShortsScreen searchParams={{}} />;
}
