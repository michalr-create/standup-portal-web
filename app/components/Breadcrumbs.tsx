const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--coral)]";

export type BreadcrumbCrumb = {
  label: string;
  href?: string;
};

/**
 * The Okruszki trail. A crumb with `href` is a link. The current page has no href.
 * Markup matches the bar CollectionChrome used before this was extracted.
 */
export default function Breadcrumbs({ crumbs }: { crumbs: readonly BreadcrumbCrumb[] }) {
  return (
    <nav
      aria-label="Okruszki"
      className="mono mb-5 text-xs uppercase"
      style={{ color: "var(--paper-mute)", letterSpacing: ".16em" }}
    >
      {crumbs.map((crumb, index) => (
        <span key={`${crumb.label}-${index}`}>
          {index > 0 ? <span aria-hidden="true">{" / "}</span> : null}
          {crumb.href ? (
            <a href={crumb.href} className={`hover:text-white ${focusRing}`}>
              {crumb.label}
            </a>
          ) : (
            <span aria-current="page" style={{ color: "var(--paper-dim)" }}>
              {crumb.label}
            </span>
          )}
        </span>
      ))}
    </nav>
  );
}
