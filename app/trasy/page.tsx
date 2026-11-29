import type { Metadata } from "next";
import { TrasyScreen, trasyMetadata } from "./screen";

export const revalidate = 1800;

export function generateMetadata(): Promise<Metadata> {
  return trasyMetadata({});
}

export default function TrasyPage() {
  return <TrasyScreen raw={{}} />;
}
