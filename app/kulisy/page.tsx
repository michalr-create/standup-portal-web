import type { Metadata } from "next";
import { KulisyScreen, kulisyMetadata } from "./screen";

export const revalidate = 3600;

export function generateMetadata(): Promise<Metadata> {
  return kulisyMetadata(1);
}

export default function KulisyPage() {
  return <KulisyScreen searchParams={{}} />;
}
