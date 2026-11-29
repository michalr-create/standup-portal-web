import type { Metadata } from "next";
import { SpecjaleScreen, specjaleMetadata } from "./screen";

export const revalidate = 3600;

export function generateMetadata(): Promise<Metadata> {
  return specjaleMetadata(1);
}

export default function SpecjalePage() {
  return <SpecjaleScreen searchParams={{}} />;
}
