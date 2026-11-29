import { RankingiScreen, metadata } from "./screen";

export const revalidate = 3600;

export { metadata };

export default function RankingiPage() {
  return <RankingiScreen searchParams={{}} />;
}
