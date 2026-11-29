import type { Metadata } from "next";
import { getAllPeople, getApprovedItemCountsByPersonId } from "@/lib/data";
import StanduperzyList from "@/app/components/StanduperzyList";
import { contentMetadata } from "@/lib/seo";

export const revalidate = 3600;

export const metadata: Metadata = contentMetadata({
  title: "Standuperzy \u2014 katalog polskiego stand-upu",
  description: "Lista os\u00f3b ze sceny stand-upowej: profile, nagrania i nadchodz\u0105ce wyst\u0119py.",
  fallbackDescription: "Lista os\u00f3b ze sceny stand-upowej: profile, nagrania i nadchodz\u0105ce wyst\u0119py.",
  pathname: "/standuperzy",
});

export default async function StanduperzyPage() {
  const [people, counts] = await Promise.all([
    getAllPeople(),
    getApprovedItemCountsByPersonId(),
  ]);
  const directory = people.map((person) => ({
    id: person.id,
    name: person.name,
    slug: person.slug,
    itemCount: counts.get(person.id) ?? 0,
  }));

  return (
    <div className="band">
      <div className="max-w-6xl mx-auto">
        <header className="mb-8">
          <div className="flex items-baseline gap-4 flex-wrap mb-2">
            <h1 className="font-black m-0 leading-none" style={{ fontSize: "clamp(32px, 4vw, 44px)", letterSpacing: "-.025em" }}>
              Standuperzy<span className="dot-accent">.</span>
            </h1>
            <span className="mono text-xs uppercase" style={{ color: "var(--paper-mute)", letterSpacing: ".16em" }}>
              {directory.length} {directory.length === 1 ? "osoba" : "os\u00f3b"} w bazie
            </span>
          </div>
          <p className="mt-2 text-sm" style={{ color: "var(--paper-dim)" }}>
            <a
              href="/standuperki"
              className="underline decoration-[var(--line-2)] underline-offset-4 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--coral)]"
            >
              Osobno zebraliśmy standuperki
            </a>
            .
          </p>
        </header>
        <StanduperzyList people={directory} />
      </div>
    </div>
  );
}
