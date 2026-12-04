import Link from "next/link";

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--coral)]";

export type BreadcrumbCrumb = {
  label: string;
  href?: string;
};

function isInternalHref(href: string): boolean {
  return href.startsWith("/") && !href.startsWith("//");
}

/**
 * The Okruszki trail. A crumb with `href` is a link. The current page has no href.
 * Internal hrefs use next/link so client navigation matches the rest of the site.
 * The rendered anchor classes stay the ones CollectionChrome used before this was extracted.
 * `lastItemClassName` is applied only to the last crumb. Omit it and the HTML stays the same.
 */
export default function Breadcrumbs({
  crumbs,
  lastItemClassName,
}: {
  crumbs: readonly BreadcrumbCrumb[];
  lastItemClassName?: string;
}) {
  const linkClass = `hover:text-white ${focusRing}`;
  return (
    <nav
      aria-label="Okruszki"
      className="mono mb-5 text-xs uppercase"
      style={{ color: "var(--paper-mute)", letterSpacing: ".16em" }}
    >
      {crumbs.map((crumb, index) => {
        const itemClass = index === crumbs.length - 1 && lastItemClassName ? lastItemClassName : undefined;
        const className = itemClass ? `${linkClass} ${itemClass}` : linkClass;
        return (
          <span key={`${crumb.label}-${index}`}>
            {index > 0 ? <span aria-hidden="true">{" / "}</span> : null}
            {crumb.href ? (
              isInternalHref(crumb.href) ? (
                <Link href={crumb.href} className={className}>
                  {crumb.label}
                </Link>
              ) : (
                <a href={crumb.href} className={className}>
                  {crumb.label}
                </a>
              )
            ) : (
              <span
                aria-current="page"
                style={{ color: "var(--paper-dim)" }}
                {...(itemClass ? { className: itemClass } : {})}
              >
                {crumb.label}
              </span>
            )}
          </span>
        );
      })}
    </nav>
  );
}
