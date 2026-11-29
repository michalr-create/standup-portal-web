import type { Metadata } from "next";
import { StandupScreen, standupMetadata } from "./screen";

export const revalidate = 3600;

export function generateMetadata(): Promise<Metadata> {
  return standupMetadata(1);
}

export default function StandupPage() {
  return <StandupScreen searchParams={{}} />;
}
