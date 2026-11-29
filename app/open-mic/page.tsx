import { OpenMicRoute, metadata } from "./screen";

export const revalidate = 1800;

export { metadata };

export default function OpenMicPage() {
  return OpenMicRoute({});
}
