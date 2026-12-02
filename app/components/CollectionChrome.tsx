import type { ReactNode } from "react";
import Breadcrumbs, { type BreadcrumbCrumb } from "./Breadcrumbs";

export type CollectionCrumb = BreadcrumbCrumb;

export type CollectionFaq = {
  question: string;
  answer: ReactNode;
};

/**
 * Header, intro and FAQ shared by the new collection pages.
 * Crumbs match the Okruszki trail used on specials and cities.
 */
export default function CollectionChrome({
  crumbs,
  h1,
  intro,
  faqs,
  children,
}: {
  crumbs: readonly CollectionCrumb[];
  h1: string;
  intro: ReactNode;
  faqs: readonly CollectionFaq[];
  children: ReactNode;
}) {
  return (
    <div className="band">
      <div className="max-w-6xl mx-auto">
        <Breadcrumbs crumbs={crumbs} />

        <header className="mb-8">
          <h1
            className="font-black m-0 leading-none"
            style={{ fontSize: "clamp(32px, 4vw, 44px)", letterSpacing: "-.025em" }}
          >
            {h1}
            <span className="dot-accent">.</span>
          </h1>
          <div className="mt-4 max-w-2xl" style={{ color: "var(--paper-dim)", fontSize: "17px" }}>
            {intro}
          </div>
        </header>

        {children}

        {faqs.length > 0 ? (
          <section className="mt-12 max-w-2xl" aria-label="Pytania">
            <dl className="m-0">
              {faqs.map((item) => (
                <div key={item.question} className="mt-4 first:mt-0">
                  <dt className="m-0 text-[15px] font-black md:text-[17px]" style={{ color: "var(--paper)" }}>
                    {item.question}
                  </dt>
                  <dd className="m-0 mt-1 text-[15px] md:text-[17px]" style={{ color: "var(--paper-dim)" }}>
                    {item.answer}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}
      </div>
    </div>
  );
}
