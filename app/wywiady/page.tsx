import type { Metadata } from "next";
import { WywiadyScreen, wywiadyMetadata } from "./screen";

export const revalidate = 3600;

export function generateMetadata(): Promise<Metadata> {
  return wywiadyMetadata(1);
}

export default function WywiadyPage() {
  return <WywiadyScreen searchParams={{}} />;
}
