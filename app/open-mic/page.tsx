import type { Metadata } from "next";
import { OpenMicRoute, openMicMetadata } from "./screen";

export const revalidate = 1800;

export function generateMetadata(): Promise<Metadata> {
  return openMicMetadata();
}

export default function OpenMicPage() {
  return OpenMicRoute({});
}
