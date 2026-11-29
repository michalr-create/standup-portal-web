import type { Metadata } from "next";
import { RoastScreen, roastMetadata } from "./screen";

export const revalidate = 3600;

export function generateMetadata(): Promise<Metadata> {
  return roastMetadata(1);
}

export default function RoastPage() {
  return <RoastScreen searchParams={{}} />;
}
