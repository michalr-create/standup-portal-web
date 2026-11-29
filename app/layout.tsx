import "./globals.css";
import type { Metadata } from "next";
import Link from "next/link";
import { getShowsWithLatestEpisode, getAllPeople, getApprovedItemCountsByPersonId } from "@/lib/data";
import { CITY_LANDINGS, cityLandingFooterLink } from "@/lib/city-landings";
import { HOME_DESCRIPTION, HOME_TITLE, OG_DEFAULT_IMAGE, SITE_LOCALE, SITE_NAME, SITE_ORIGIN, TITLE_TEMPLATE } from "@/lib/seo";
import { FOOTER_FORMAT_LIMIT, footerShows } from "@/lib/home-shows";
import { peopleByActivity } from "@/lib/standuperzy-directory";
import MobileDrawer from "./components/MobileDrawer";
import InstallButton, { InstallBand, InstallProvider } from "./components/InstallButton";
import NavSearch from "./components/NavSearch";
import AuthStatus from "./components/AuthStatus";
import HeaderSearchLink from "./components/HeaderSearchLink";
import AdminModeProvider from "./components/AdminMode";
import AdminNavLink from "./components/AdminNavLink";
import LibraryProvider from "./components/LibraryProvider";
import ResumeRefresh from "./components/ResumeRefresh";
import ConsentBanner from "./components/ConsentBanner";
import ParskaAnalytics from "./components/ParskaAnalytics";
import SiteLegalLinks from "./components/SiteLegalLinks";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  title: {
    default: HOME_TITLE,
    template: TITLE_TEMPLATE,
  },
  description: HOME_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    locale: SITE_LOCALE,
    url: `${SITE_ORIGIN}/`,
    siteName: SITE_NAME,
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    images: [OG_DEFAULT_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    images: [OG_DEFAULT_IMAGE],
  },
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [
      { url: "/apple-touch-icon.svg" },
      { url: "/favicon-180.png", sizes: "180x180" },
    ],
  },
};

export const revalidate = 3600;

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [showActivity, people, itemCounts] = await Promise.all([
    getShowsWithLatestEpisode(),
    getAllPeople(),
    getApprovedItemCountsByPersonId(),
  ]);
  const footerPeople = peopleByActivity(people, itemCounts, 8);
  const footerFormatShows = footerShows(showActivity, FOOTER_FORMAT_LIMIT);

  // Desktop nav includes Open mic. The row scrolls inside the bar so it is not
  // clipped (the nav itself is overflow-x-clip). Trasy stays off that bar
  // (UX-11); the burger menu and the footer link to /trasy.
  const navLinks = [
    { href: "/", label: "Start" },
    { href: "/standup", label: "Standup" },
    { href: "/formaty", label: "Formaty" },
    { href: "/wywiady", label: "Wywiady" },
    { href: "/shorts", label: "Shorts" },
    { href: "/kulisy", label: "Kulisy" },
    { href: "/roast", label: "Roast" },
    { href: "/rankingi", label: "Rankingi" },
    { href: "/nostalgia", label: "Nostalgia" },
    { href: "/standuperzy", label: "Standuperzy" },
    { href: "/open-mic", label: "Open mic" },
    { href: "/ulubione", label: "Ulubione" },
  ];

  return (
    <html lang="pl">
      <head>
        <meta name="theme-color" content="#0B0B0B" />
      </head>
      <body>
        <ResumeRefresh />
        <LibraryProvider>
        <AdminModeProvider>
        {/* NAV */}
        <nav
          className="sticky top-0 z-40 overflow-x-clip"
          style={{
            background: "rgba(11,11,11,.75)",
            backdropFilter: "blur(14px)",
            WebkitBackdropFilter: "blur(14px)",
            borderBottom: "1px solid var(--line)",
          }}
        >
          <InstallProvider>
            {/* Logo left, actions right. Below lg the nav is hidden, so justify-between pins the group to the edge. */}
            <div className="flex items-center justify-between flex-nowrap gap-3 px-3 py-3 sm:gap-4 sm:px-4 lg:py-4 xl:gap-6 xl:px-10">
              <Link
                href="/"
                className="flex items-baseline gap-0.5 font-black text-2xl lg:text-3xl shrink-0"
                style={{ letterSpacing: "-.03em" }}
              >
                parska<span className="dot-accent">.</span>
              </Link>

              <ul className="scrollbar-hide hidden min-w-0 flex-1 list-none gap-0.5 overflow-x-auto p-0 m-0 lg:flex xl:gap-1">
                {navLinks.map((link) => (
                  <li key={link.href} className="shrink-0">
                    <Link
                      href={link.href}
                      className="px-2 py-2 xl:px-3 rounded-full font-semibold text-sm whitespace-nowrap transition-all hover:bg-[var(--ink-3)] flex items-center gap-1.5"
                      style={{ color: "var(--paper-dim)" }}
                    >
                      {link.href === "/ulubione" && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                          <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                        </svg>
                      )}
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>

              <div className="flex shrink-0 items-center gap-2 sm:gap-3 lg:gap-4 xl:gap-6">
                <NavSearch />
                <InstallButton />
                <AdminNavLink />
                <HeaderSearchLink />
                <AuthStatus />
                <MobileDrawer />
              </div>
            </div>
            <InstallBand />
          </InstallProvider>
        </nav>

        {/* MAIN */}
        <main>{children}</main>

        {/* FOOTER */}
        <footer
          className="px-6 lg:px-10 pt-16 pb-10"
          style={{ background: "var(--ink-2)", borderTop: "1px solid var(--line)" }}
        >
          <div className="grid grid-cols-1 md:grid-cols-4 gap-10 max-w-6xl mx-auto">
            <div className="md:col-span-1">
              <div className="font-black text-3xl mb-3" style={{ letterSpacing: "-.03em" }}>
                parska<span className="dot-accent">.</span>
              </div>
              <p className="text-sm leading-relaxed mb-4" style={{ color: "var(--paper-dim)" }}>
                {"Niezale\u017cny agregator polskiego stand-upu. R\u0119cznie moderowane zestawienia nowych nagra\u0144, specjali, wywiad\u00f3w i format\u00f3w."}
              </p>
              <div className="mono text-xs uppercase" style={{ color: "var(--paper-mute)", letterSpacing: ".18em" }}>
                {"parska.pl \u00b7 od 2025"}
              </div>
            </div>

            <div>
              <h5 className="mono text-xs uppercase mb-4" style={{ color: "var(--paper-mute)", letterSpacing: ".18em" }}>
                {"Tre\u015bci"}
              </h5>
              <ul className="space-y-2">
                {navLinks.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} className="text-sm hover:text-white transition-colors" style={{ color: "var(--paper-dim)" }}>
                      {link.label}
                    </Link>
                  </li>
                ))}
                <li>
                  <Link href="/trasy" className="text-sm hover:text-white transition-colors" style={{ color: "var(--paper-dim)" }}>
                    Trasy
                  </Link>
                </li>
                <li>
                  <Link href="/specjale" className="text-sm hover:text-white transition-colors" style={{ color: "var(--paper-dim)" }}>
                    Specjale
                  </Link>
                </li>
                <li>
                  <Link href="/specjale/2026" className="text-sm hover:text-white transition-colors" style={{ color: "var(--paper-dim)" }}>
                    Nowe speciale 2026
                  </Link>
                </li>
                <li>
                  <Link href="/specjale/najlepsze" className="text-sm hover:text-white transition-colors" style={{ color: "var(--paper-dim)" }}>
                    Najchętniej oglądane
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h5 className="mono text-xs uppercase mb-4" style={{ color: "var(--paper-mute)", letterSpacing: ".18em" }}>
                Standuperzy
              </h5>
              <ul className="space-y-2">
                {footerPeople.map((p) => (
                  <li key={p.slug}>
                    <Link href={"/standuper/" + p.slug} className="text-sm hover:text-white transition-colors" style={{ color: "var(--paper-dim)" }}>
                      {p.name}
                    </Link>
                  </li>
                ))}
                <li className="pt-2">
                  <Link href="/standuperzy" className="text-sm font-bold hover:text-white transition-colors" style={{ color: "var(--coral)" }}>
                    {"Wszyscy standuperzy \u2192"}
                  </Link>
                </li>
                <li>
                  <Link href="/standuperki" className="text-sm hover:text-white transition-colors" style={{ color: "var(--paper-dim)" }}>
                    Standuperki
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h5 className="mono text-xs uppercase mb-4" style={{ color: "var(--paper-mute)", letterSpacing: ".18em" }}>
                Formaty
              </h5>
              <ul className="space-y-2">
                {footerFormatShows.map((s) => (
                  <li key={s.slug}>
                    <Link href={"/format/" + s.slug} className="text-sm hover:text-white transition-colors" style={{ color: "var(--paper-dim)" }}>
                      {s.name}
                    </Link>
                  </li>
                ))}
                <li className="pt-2">
                  <Link href="/formaty" className="text-sm font-bold hover:text-white transition-colors" style={{ color: "var(--coral)" }}>
                    {"Wszystkie formaty \u2192"}
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <nav aria-label="Miasta" className="max-w-6xl mx-auto mt-8">
            <h5 className="mono text-xs uppercase mb-2" style={{ color: "var(--paper-mute)", letterSpacing: ".18em" }}>
              Miasta
            </h5>
            <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0">
              {CITY_LANDINGS.map((city) => {
                const link = cityLandingFooterLink(city);
                return (
                  <li key={city.slug}>
                    <Link
                      href={link.href}
                      className="text-xs hover:text-white transition-colors"
                      style={{ color: "var(--paper-mute)" }}
                    >
                      {link.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          <div
            className="max-w-6xl mx-auto mt-10 pt-6 flex flex-col sm:flex-row justify-between items-center gap-4 mono text-xs uppercase"
            style={{ borderTop: "1px solid var(--line)", color: "var(--paper-mute)", letterSpacing: ".14em" }}
          >
            <span>{"\u00a9 2026 parska.pl \u00b7 r\u0119czna moderacja, codziennie"}</span>
            <span>{"Agregator tre\u015bci. Wszystkie prawa nale\u017c\u0105 do tw\u00f3rc\u00f3w."}</span>
          </div>
          <div className="max-w-6xl mx-auto mt-4">
            <SiteLegalLinks />
          </div>
        </footer>
        <ConsentBanner />
        <ParskaAnalytics />
        </AdminModeProvider>
        </LibraryProvider>
      </body>
    </html>
  );
}

