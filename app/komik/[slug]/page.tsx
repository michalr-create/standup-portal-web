import { permanentRedirect } from "next/navigation";
import { getAllPeople, getPersonBySlug } from "@/lib/data";
import { personAliasTarget } from "@/lib/slug-alias-lookup";
import { slugRedirectPath } from "@/lib/slug-redirect";

type Props = {
  params: Promise<{ slug: string }>;
};

export const revalidate = 3600;

export async function generateStaticParams() {
  try {
    const people = await getAllPeople();
    return people.map((person) => ({ slug: person.slug }));
  } catch {
    return [];
  }
}

export default async function KomikRedirect({ params }: Props) {
  const { slug } = await params;
  const person = await getPersonBySlug(slug);
  if (person?.slug) permanentRedirect(`/standuper/${person.slug}`);
  const path = slugRedirectPath("standuper", slug, await personAliasTarget(slug));
  permanentRedirect(path ?? `/standuper/${slug}`);
}
