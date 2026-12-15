import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { odcinekLabel } from "./view-count.ts";
import {
  HOME_DESCRIPTION,
  HOME_TITLE,
  OG_DEFAULT_IMAGE,
  OG_VIDEO_HEIGHT,
  OG_VIDEO_WIDTH,
  ROBOTS_DISALLOW,
  SITEMAP_STATIC_PATHS,
  absoluteUrl,
  buildSitemap,
  applyFormatEpisodeCount,
  clipDescription,
  contentMetadata,
  fixBrokenDiacritics,
  FORMAT_EPISODE_COUNT_TOKEN,
  SEO_COPY_OVERRIDES,
  withSeoCopyOverride,
  isBlockedSitemapPath,
  listingCanonical,
  noindexMetadata,
  pageFromSearch,
  robotsPolicy,
  personDocumentTitle,
  specialDocumentTitle,
  specialFallbackDescription,
  specialLastModified,
  withSiteTitle,
} from "./seo.ts";

test("canonicals stay on the apex host", () => {
  assert.equal(absoluteUrl("/"), "https://parska.pl/");
  assert.equal(absoluteUrl("/standup"), "https://parska.pl/standup");
  assert.equal(absoluteUrl("/standup/"), "https://parska.pl/standup");
  assert.equal(listingCanonical("/specjale", 1), "https://parska.pl/specjale");
  assert.equal(listingCanonical("/specjale", 2), "https://parska.pl/specjale?page=2");
  assert.equal(listingCanonical("/format/litosci", 3), "https://parska.pl/format/litosci?page=3");
  assert.equal(pageFromSearch(undefined), 1);
  assert.equal(pageFromSearch("1"), 1);
  assert.equal(pageFromSearch("2"), 2);
  assert.equal(pageFromSearch(["4"]), 4);
  assert.equal(pageFromSearch("0"), 1);
  assert.equal(pageFromSearch("page"), 1);
  for (const url of [
    absoluteUrl("/"),
    listingCanonical("/standuper/abelard-giza", 1),
    listingCanonical("/standup", 2),
  ]) {
    assert.equal(url.includes("www."), false);
    assert.equal(url.startsWith("https://parska.pl"), true);
  }
});

test("descriptions clip to 160 and restore broken category diacritics", () => {
  assert.equal(fixBrokenDiacritics("Krotkie klipy i shorty"), "Kr\u00f3tkie klipy i shorty");
  assert.equal(
    fixBrokenDiacritics("Vlogi, relacje z wystepow, zapowiedzi i materialy zza kulis"),
    "Vlogi, relacje z wyst\u0119p\u00f3w, zapowiedzi i materia\u0142y zza kulis",
  );
  const bio = "a".repeat(180);
  assert.equal(clipDescription(bio, "fallback").length, 160);
  assert.equal(clipDescription("  ", "Nagrania."), "Nagrania.");
  assert.equal(clipDescription(null, "Nagrania."), "Nagrania.");
  assert.equal(clipDescription("Krotkie\nklipy", "fallback"), "Kr\u00f3tkie klipy");
});

test("clipDescription keeps a short text, finished sentences, and a whole word", () => {
  assert.equal(clipDescription("  Krótki opis stand-upu.  ", "fallback"), "Krótki opis stand-upu.");
  assert.equal(clipDescription("ą".repeat(160), "fallback"), "ą".repeat(160));
  assert.equal(
    clipDescription("Pierwsze zdanie. Drugie też jest krótkie.", "fallback"),
    "Pierwsze zdanie. Drugie też jest krótkie.",
  );

  const first = "Pierwsze zdanie jest krótkie.";
  const second = " Drugie też.";
  const unfinished = " " + "niedokończone zdanie bez kropki ".repeat(8);
  const sentences = first + second + unfinished;
  const continued = first + second + " " + "niedokończone zdanie bez kropki ".repeat(3) + "niedokończone zdanie…";
  assert.equal(sentences.length > 160, true);
  assert.equal(continued.length <= 160, true);
  assert.equal(clipDescription(sentences, "fallback"), continued);
  assert.notEqual(clipDescription(sentences, "fallback"), first);
  assert.notEqual(clipDescription(sentences, "fallback"), first + second);
  assert.equal(clipDescription(null, sentences), continued);
  assert.equal(
    clipDescription("Czy to już koniec? " + "słowo ".repeat(40), "fallback"),
    "Czy to już koniec? " + "słowo ".repeat(22) + "słowo…",
  );
  assert.equal(
    clipDescription("Zapowiedź kończy się tutaj… " + "słowo ".repeat(40), "fallback"),
    "Zapowiedź kończy się tutaj… " + "słowo ".repeat(21) + "słowo…",
  );

  const commaCut = "alfa ".repeat(30) + "beta, " + "gamma ".repeat(10);
  assert.equal(clipDescription(commaCut, "fallback"), "alfa ".repeat(30) + "beta…");
  const dashCut = "alfa ".repeat(30) + "beta— " + "gamma ".repeat(10);
  assert.equal(clipDescription(dashCut, "fallback"), "alfa ".repeat(30) + "beta…");
  assert.equal(clipDescription(commaCut, "fallback").length <= 160, true);
  assert.equal(clipDescription(commaCut, "fallback").includes("beta,…"), false);

  const keptHyphen = "wyraz ".repeat(24) + "40-latka " + "kontynuacja ".repeat(5);
  const kept = clipDescription(keptHyphen, "fallback");
  assert.equal(kept, "wyraz ".repeat(24) + "40-latka…");
  assert.equal(kept.length <= 160, true);
  assert.equal(kept.includes("40-lat…"), false);

  const splitHyphen = "wyraz ".repeat(26) + "40-latka " + "dalej ".repeat(10);
  const omitted = clipDescription(splitHyphen, "fallback");
  assert.equal(omitted, "wyraz ".repeat(25) + "wyraz…");
  assert.equal(omitted.includes("40-"), false);
  assert.equal(splitHyphen.slice(0, 160).includes("40-l"), true);

  const polish = "Zażółć gęślą jaźń ".repeat(15);
  const polishClip = clipDescription(polish, "fallback");
  assert.equal(polishClip, "Zażółć gęślą jaźń ".repeat(8) + "Zażółć gęślą…");
  assert.equal(polishClip.length <= 160, true);
  assert.match(polishClip, /[ąćęłńóśźż]/);
  assert.equal(polishClip.endsWith("gęślą…"), true);

  assert.equal(clipDescription("ą".repeat(180), "fallback"), "ą".repeat(160));
  assert.equal(clipDescription("ą".repeat(180), "fallback").includes("…"), false);
  assert.equal(clipDescription("b".repeat(170) + " koniec", "fallback"), "b".repeat(160));
  assert.equal(clipDescription("Krótko. " + "B".repeat(200), "fallback"), "Krótko.");
});

test("clipDescription extends a short profile bio into the next sentence", () => {
  const first = "Sebastian Rejent — polski stand-uper.";
  const bio =
    first +
    " Stand-up robi od 2010 roku, zaczynał w klubie Lorelei; występował w „Comedy Central Prezentuje” i brał udział w roastach, m.in. Michała Szpaka.";
  assert.equal(first.length < 80, true);
  assert.equal(bio.length > 160, true);
  const clipped = clipDescription(bio, "Nagrania.");
  const expected =
    "Sebastian Rejent — polski stand-uper. Stand-up robi od 2010 roku, zaczynał w klubie Lorelei; występował w „Comedy Central Prezentuje” i brał udział w roastach…";
  assert.equal(clipped, expected);
  assert.equal(clipped.length <= 160, true);
  assert.equal(clipped.startsWith(`${first} `), true);
  assert.notEqual(clipped, first);
  assert.match(clipped, /roastach…$/);
  assert.equal(clipped.includes("m.in."), false);

  const meta = contentMetadata({
    title: "Sebastian Rejent — stand-up, nagrania i występy",
    description: bio,
    fallbackDescription: "Nagrania, specjale, formaty i nadchodzące występy: Sebastian Rejent w polskim stand-upie.",
    pathname: "/standuper/sebastian-rejent",
    openGraphType: "profile",
  });
  assert.equal(meta.description, expected);
  assert.equal(meta.openGraph?.description, expected);
  assert.equal(meta.twitter?.description, expected);
  assert.equal(meta.alternates?.canonical, "https://parska.pl/standuper/sebastian-rejent");
  assert.equal(meta.openGraph?.type, "profile");

  const abbreviated =
    "Ola Petrus — polska stand-uperka. Na parska.pl można obejrzeć jej nagrania stand-upu z lat 2016–2019, m.in. występy na open micach w warszawskich Hybrydach (2016). Nagrania i terminy.";
  const stoppedAtAbbreviation =
    "Ola Petrus — polska stand-uperka. Na parska.pl można obejrzeć jej nagrania stand-upu z lat 2016–2019, m.in.";
  const abbreviatedClip = clipDescription(abbreviated, "fallback");
  assert.equal(
    abbreviatedClip,
    "Ola Petrus — polska stand-uperka. Na parska.pl można obejrzeć jej nagrania stand-upu z lat 2016–2019, m.in. występy na open micach w warszawskich Hybrydach…",
  );
  assert.notEqual(abbreviatedClip, stoppedAtAbbreviation);
  assert.equal(abbreviatedClip.startsWith(`${stoppedAtAbbreviation} `), true);
  assert.equal(abbreviatedClip.length <= 160, true);
});

/** Listing totals from the format page on 7.12.2026. The copy reads this number, it does not store it. */
const FORMAT_LISTING_TOTAL: Record<string, number> = {
  "/format/zero-presji": 31,
  "/format/masz-minute": 43,
};

const SEO_OVERRIDE_EXPECTATIONS: Record<string, { title?: string; description: string; generatedTitle: string }> = {
  "/format/zero-presji": {
    title: "Zero Presji Show — odcinki stand-up, goście",
    description:
      "Wszystkie odcinki Zero Presji Show: stand-up z gośćmi na żywo. Prowadzą Kacper Ruciński, Czarek Sikora i Wojciech Tremiszewski. 31 odcinków z lat 2025–2026.",
    generatedTitle: "Zero Presji Show — odcinki, goście",
  },
  "/format/masz-minute": {
    title: "Masz minutę — odcinki stand-up, goście",
    description:
      "Masz minutę: wszystkie odcinki stand-up z gośćmi, także sezon 4. Adam Sobaniec, Łukasz Kowalski, Mieszko Minkiewicz i Sebastian Rejent. 43 odcinki (2023–2026).",
    generatedTitle: "Masz minutę — odcinki, goście",
  },
  "/format/litosci": {
    title: "Litości — improwizowany stand-up, odcinki",
    description:
      "„Litości” — improwizowany stand-up na żywo, z publicznością. Regularnie grają Łukasz Wolski, Krzysztof Kasparek i Tomek Machnicki. Odcinki z lat 2023–2026.",
    generatedTitle: "Litości — odcinki, goście",
  },
  "/standuper/adam-gajda": {
    title: "Adam Gajda — stand-up, Nadzieja polskiej wsi",
    description:
      "Adam Gajda z Łaska, autor programu „Nadzieja polskiej wsi”. Na parska.pl są m.in. „Żółwik” z festiwalu SZPAK oraz występy w „Litości” i podcaście BITy.",
    generatedTitle: "Adam Gajda — stand-up i nagrania",
  },
  "/standuper/bartosz-gajda": {
    title: "Bartosz Gajda — stand-up, programy i występy",
    description:
      "Bartosz Gajda — programy „Nie jestem frajerem” (2020), „Stand up dla 40-latka” (2024) i „Cienka czerwona linia” (2026). Nagrania i terminy występów na parska.",
    generatedTitle: "Bartosz Gajda — stand-up, nagrania i terminy",
  },
  "/standuper/sebastian-rejent": {
    title: "Sebastian Rejent — stand-up, Ku lepszej Polsce",
    description:
      "Sebastian Rejent jeździ z programem „Ku lepszej Polsce”. Na parska.pl nagrania „Voilà” (2022), „Optima Forma” (2023) i terminy, też z Kowalskim i Zalewskim.",
    generatedTitle: "Sebastian Rejent — stand-up, nagrania i terminy",
  },
};

function absoluteTitle(title: unknown): string {
  if (title && typeof title === "object" && "absolute" in title && typeof title.absolute === "string") {
    return title.absolute;
  }
  return "";
}

test("hand-written SEO overrides are emitted exactly", () => {
  assert.deepEqual(Object.keys(SEO_COPY_OVERRIDES).sort(), Object.keys(SEO_OVERRIDE_EXPECTATIONS).sort());
  for (const [pathname, expected] of Object.entries(SEO_OVERRIDE_EXPECTATIONS)) {
    const override = SEO_COPY_OVERRIDES[pathname];
    assert.ok(override, pathname);
    assert.equal(override.title, expected.title);
    const listingTotal = FORMAT_LISTING_TOTAL[pathname] ?? null;
    const emitted = applyFormatEpisodeCount(override.description, listingTotal);
    assert.equal(emitted, expected.description);
    assert.equal(emitted.length <= 160, true);
    assert.equal(emitted.includes(FORMAT_EPISODE_COUNT_TOKEN), false);
    if (listingTotal != null) {
      assert.equal(override.description.includes(FORMAT_EPISODE_COUNT_TOKEN), true);
      assert.equal(override.description.includes(String(listingTotal)), false);
      assert.equal(emitted.includes(`${listingTotal} odcink`), true);
    } else {
      assert.equal(override.description, expected.description);
      assert.equal(override.description.includes(FORMAT_EPISODE_COUNT_TOKEN), false);
    }
    const copy = withSeoCopyOverride(pathname, expected.generatedTitle, "Opis z bazy, który nie może trafić do meta.");
    assert.equal(copy.preserveDescription, true);
    assert.equal(copy.title, expected.title ?? expected.generatedTitle);
    assert.equal(applyFormatEpisodeCount(copy.description ?? "", listingTotal), expected.description);
    const meta = contentMetadata({
      title: copy.title,
      description: emitted,
      fallbackDescription: "Fallback, którego nie wolno użyć.",
      pathname,
      page: pathname === "/format/zero-presji" ? 2 : 1,
      preserveDescription: copy.preserveDescription,
      openGraphType: pathname.startsWith("/standuper/") ? "profile" : "website",
    });
    const social = withSiteTitle(copy.title);
    assert.equal(meta.description, expected.description);
    assert.equal(meta.openGraph?.description, expected.description);
    assert.equal(meta.twitter?.description, expected.description);
    assert.equal(absoluteTitle(meta.title), social);
    assert.equal(meta.openGraph?.title, social);
    assert.equal(meta.twitter?.title, social);
    assert.equal(meta.description?.includes(" — parska."), false);
    assert.equal(social.endsWith(" — parska."), true);
    assert.equal(meta.robots, undefined);
    assert.notEqual(meta.description, "Opis z bazy, który nie może trafić do meta.");
    if (expected.description.length > 160) {
      assert.notEqual(meta.description, clipDescription(expected.description, "fallback"));
    }
  }

  const zero = contentMetadata({
    title: withSeoCopyOverride(
      "/format/zero-presji",
      "Zero Presji Show — odcinki, goście",
      null,
    ).title,
    description: SEO_OVERRIDE_EXPECTATIONS["/format/zero-presji"]?.description,
    fallbackDescription: "fallback",
    pathname: "/format/zero-presji",
    page: 2,
    preserveDescription: true,
  });
  assert.equal(zero.alternates?.canonical, "https://parska.pl/format/zero-presji?page=2");

  const long = `${SEO_OVERRIDE_EXPECTATIONS["/format/litosci"]?.description} Drugie zdanie przekracza limit meta.`;
  assert.equal(long.length > 160, true);
  const kept = contentMetadata({
    title: "Litości — improwizowany stand-up, odcinki",
    description: long,
    fallbackDescription: "fallback",
    pathname: "/format/litosci",
    preserveDescription: true,
  });
  assert.equal(kept.description, long);
  assert.equal(kept.openGraph?.description, long);
  assert.equal(kept.twitter?.description, long);
  assert.notEqual(kept.description, clipDescription(long, "fallback"));

  const untouched = withSeoCopyOverride("/format/wahanie", "Wahanie — odcinki, goście", "Opis formatu.");
  assert.equal(untouched.preserveDescription, false);
  assert.equal(untouched.title, "Wahanie — odcinki, goście");
  assert.equal(untouched.description, "Opis formatu.");

  const format = readFileSync(new URL("../app/format/[slug]/screen.tsx", import.meta.url), "utf8");
  const profile = readFileSync(new URL("../app/standuper/[slug]/page.tsx", import.meta.url), "utf8");
  const qFormat = readFileSync(new URL("../app/q/format/[slug]/page.tsx", import.meta.url), "utf8");
  assert.match(format, /withSeoCopyOverride\(\s*`\/format\/\$\{show\.slug\}`,\s*`\$\{show\.name\} \\u2014 odcinki, goście`,\s*show\.description,/);
  assert.match(format, /preserveDescription: copy\.preserveDescription/);
  assert.match(format, /\{show\.description\}/);
  assert.match(profile, /withSeoCopyOverride\(/);
  assert.match(profile, /personDocumentTitle\(person\.name, upcomingCount\)/);
  assert.match(profile, /bio: person\.bio/);
  assert.match(profile, /\{person\.bio\}/);
  assert.match(qFormat, /return formatMetadata\(slug, pageFromSearch\(query\.page\)\)/);
  assert.match(format, /\{show\.name\}<span className="dot-accent">\.<\/span>/);
  assert.doesNotMatch(format, /odcinki i nagrania/);
});

test("format descriptions use the listing total and stay within 160 characters", () => {
  const zero = SEO_COPY_OVERRIDES["/format/zero-presji"]?.description ?? "";
  const masz = SEO_COPY_OVERRIDES["/format/masz-minute"]?.description ?? "";
  const zeroAt31 = applyFormatEpisodeCount(zero, 31);
  const maszAt43 = applyFormatEpisodeCount(masz, 43);
  assert.equal(
    zeroAt31,
    "Wszystkie odcinki Zero Presji Show: stand-up z gośćmi na żywo. Prowadzą Kacper Ruciński, Czarek Sikora i Wojciech Tremiszewski. 31 odcinków z lat 2025–2026.",
  );
  assert.equal(zeroAt31.length, 156);
  assert.equal(odcinekLabel(31), "odcinków");
  assert.equal(
    maszAt43,
    "Masz minutę: wszystkie odcinki stand-up z gośćmi, także sezon 4. Adam Sobaniec, Łukasz Kowalski, Mieszko Minkiewicz i Sebastian Rejent. 43 odcinki (2023–2026).",
  );
  assert.equal(maszAt43.length, 159);
  assert.equal(odcinekLabel(43), "odcinki");
  assert.equal(withSiteTitle("Zero Presji Show — odcinki stand-up, goście").length, 53);
  assert.equal(withSiteTitle("Masz minutę — odcinki stand-up, goście").length, 48);

  const zeroAbsent =
    "Wszystkie odcinki Zero Presji Show: stand-up z gośćmi na żywo. Prowadzą Kacper Ruciński, Czarek Sikora i Wojciech Tremiszewski. Lata 2025–2026.";
  const maszAbsent =
    "Masz minutę: wszystkie odcinki stand-up z gośćmi, także sezon 4. Adam Sobaniec, Łukasz Kowalski, Mieszko Minkiewicz i Sebastian Rejent. Lata 2023–2026.";
  for (const missing of [null, undefined, 0, -1, 1.5, Number.NaN]) {
    assert.equal(applyFormatEpisodeCount(zero, missing), zeroAbsent);
    assert.equal(applyFormatEpisodeCount(masz, missing), maszAbsent);
  }

  const totals = [1, 2, 4, 5, 11, 12, 21, 22, 31, 32, 43, 44, 45, 99, 100, 101, 1000, 1_000_000];
  for (const [template, years] of [
    [zero, "2025\u20132026"],
    [masz, "2023\u20132026"],
  ] as const) {
    for (const total of totals) {
      const text = applyFormatEpisodeCount(template, total);
      assert.equal(text.length <= 160, true, `${years} ${total} is ${text.length}`);
      assert.equal(text.includes(FORMAT_EPISODE_COUNT_TOKEN), false);
      assert.equal(text.includes(years), true);
      assert.equal(text.includes("na parska."), false);
      assert.equal(text.includes(" — parska."), false);
      const counted = text.match(/(\d+) odc(?:inków|inki|inek)/);
      const phrase = `${total} ${odcinekLabel(total)}`;
      const fits = template.replaceAll(FORMAT_EPISODE_COUNT_TOKEN, phrase).length <= 160;
      if (fits) {
        assert.equal(counted?.[1], String(total), text);
        assert.equal(text.includes(phrase), true);
      } else {
        assert.equal(counted, null, text);
      }
    }
  }

  const litosci = SEO_COPY_OVERRIDES["/format/litosci"]?.description ?? "";
  assert.equal(applyFormatEpisodeCount(litosci, 31), litosci);
  assert.equal(litosci.includes(FORMAT_EPISODE_COUNT_TOKEN), false);

  const format = readFileSync(new URL("../app/format/[slug]/screen.tsx", import.meta.url), "utf8");
  const metaFn = format.slice(
    format.indexOf("export async function formatMetadata"),
    format.indexOf("export async function generateMetadata"),
  );
  assert.match(metaFn, /getShowEpisodesPage\(\s*show\.slug,\s*PUBLIC_LISTING_PAGE_SIZE,/);
  assert.match(metaFn, /total = episodes\.total/);
  assert.match(metaFn, /applyFormatEpisodeCount\(description, total\)/);
  assert.ok(metaFn.indexOf("getShowEpisodesPage") < metaFn.indexOf("episodes.total"));
  assert.ok(metaFn.indexOf("episodes.total") < metaFn.indexOf("applyFormatEpisodeCount"));
  assert.ok(metaFn.indexOf("applyFormatEpisodeCount") < metaFn.indexOf("contentMetadata"));
  assert.doesNotMatch(metaFn, /31 odcink/);
  assert.doesNotMatch(metaFn, /43 odcink/);
  assert.match(format, /catalogTotal: episodes\.total/);
});

test("personDocumentTitle names terminy only when upcoming events exist", () => {
  const withDates = personDocumentTitle("Abelard Giza", 4);
  const withoutDates = personDocumentTitle("Abelard Giza", 0);
  assert.equal(withDates, "Abelard Giza \u2014 stand-up, nagrania i terminy");
  assert.equal(withoutDates, "Abelard Giza \u2014 stand-up i nagrania");
  assert.equal(personDocumentTitle("Sebastian Rejent", 1), "Sebastian Rejent \u2014 stand-up, nagrania i terminy");
  assert.equal(personDocumentTitle("Adam Gajda", 0), "Adam Gajda \u2014 stand-up i nagrania");
  for (const title of [withDates, withoutDates]) {
    assert.equal(/\b20\d{2}\b/.test(title), false);
    assert.equal(title.includes("parska."), false);
    const meta = contentMetadata({
      title,
      description: "Opis z biogramu.",
      fallbackDescription: "Nagrania.",
      pathname: "/standuper/abelard-giza",
      openGraphType: "profile",
    });
    const social = withSiteTitle(title);
    assert.equal(absoluteTitle(meta.title), social);
    assert.equal(meta.openGraph?.title, social);
    assert.equal(meta.twitter?.title, social);
    assert.equal(social.endsWith(" \u2014 parska."), true);
    assert.equal(meta.alternates?.canonical, "https://parska.pl/standuper/abelard-giza");
    assert.equal(meta.openGraph?.type, "profile");
  }

  const plain = withSeoCopyOverride("/standuper/abelard-giza", withoutDates, "Bio Abelarda zostaje opisem.");
  assert.equal(plain.preserveDescription, false);
  assert.equal(plain.title, withoutDates);
  assert.equal(plain.description, "Bio Abelarda zostaje opisem.");

  const profile = readFileSync(new URL("../app/standuper/[slug]/page.tsx", import.meta.url), "utf8");
  const metaStart = profile.indexOf("export async function generateMetadata");
  const pageStart = profile.indexOf("export default async function StanduperPage");
  assert.ok(metaStart > 0 && pageStart > metaStart);
  const metaFn = profile.slice(metaStart, pageStart);
  assert.match(metaFn, /const now = new Date\(\)/);
  assert.match(metaFn, /countUpcomingEventsForPerson\(person\.id, now\)/);
  assert.match(metaFn, /personDocumentTitle\(person\.name, upcomingCount\)/);
  assert.match(metaFn, /withSeoCopyOverride\(/);
  assert.match(metaFn, /pathname: `\/standuper\/\$\{person\.slug\}`/);
  assert.match(metaFn, /openGraphType: "profile"/);
  assert.doesNotMatch(metaFn, /nagrania i wyst/);
  assert.match(profile, /export const revalidate = 3600/);
  assert.match(profile.slice(pageStart), /countUpcomingEventsForPerson\(person\.id, now\)/);
  assert.match(profile.slice(pageStart), /\{person\.name\}<span className="dot-accent">\.<\/span>/);
});

test("Rejent and Adam Gajda overrides win, and Bartosz Gajda stays as written", () => {
  const rejentTitle = "Sebastian Rejent \u2014 stand-up, Ku lepszej Polsce";
  const rejentDescription =
    "Sebastian Rejent je\u017adzi z programem \u201eKu lepszej Polsce\u201d. Na parska.pl nagrania \u201eVoil\u00e0\u201d (2022), \u201eOptima Forma\u201d (2023) i terminy, te\u017c z Kowalskim i Zalewskim.";
  const adamTitle = "Adam Gajda \u2014 stand-up, Nadzieja polskiej wsi";
  const adamDescription =
    "Adam Gajda z \u0141aska, autor programu \u201eNadzieja polskiej wsi\u201d. Na parska.pl s\u0105 m.in. \u201e\u017b\u00f3\u0142wik\u201d z festiwalu SZPAK oraz wyst\u0119py w \u201eLito\u015bci\u201d i podca\u015bcie BITy.";
  const bartoszTitle = "Bartosz Gajda \u2014 stand-up, programy i wyst\u0119py";
  const bartoszDescription =
    "Bartosz Gajda \u2014 programy \u201eNie jestem frajerem\u201d (2020), \u201eStand up dla 40-latka\u201d (2024) i \u201eCienka czerwona linia\u201d (2026). Nagrania i terminy wyst\u0119p\u00f3w na parska.";

  assert.equal(rejentDescription.length, 156);
  assert.equal(adamDescription.length, 151);
  assert.equal(withSiteTitle(rejentTitle).length, 56);
  assert.equal(withSiteTitle(adamTitle).length, 54);

  const cases = [
    {
      pathname: "/standuper/sebastian-rejent",
      title: rejentTitle,
      description: rejentDescription,
      generated: personDocumentTitle("Sebastian Rejent", 18),
    },
    {
      pathname: "/standuper/adam-gajda",
      title: adamTitle,
      description: adamDescription,
      generated: personDocumentTitle("Adam Gajda", 0),
    },
  ] as const;
  for (const entry of cases) {
    const override = SEO_COPY_OVERRIDES[entry.pathname];
    assert.equal(override?.title, entry.title);
    assert.equal(override?.description, entry.description);
    assert.notEqual(entry.generated, entry.title);
    const copy = withSeoCopyOverride(entry.pathname, entry.generated, "Bio z bazy nie wchodzi do meta.");
    assert.equal(copy.preserveDescription, true);
    assert.equal(copy.title, entry.title);
    assert.equal(copy.description, entry.description);
    const meta = contentMetadata({
      title: copy.title,
      description: copy.description,
      fallbackDescription: "Fallback, kt\u00f3rego nie wolno u\u017cy\u0107.",
      pathname: entry.pathname,
      openGraphType: "profile",
      preserveDescription: copy.preserveDescription,
    });
    const social = withSiteTitle(entry.title);
    assert.equal(absoluteTitle(meta.title), social);
    assert.equal(meta.openGraph?.title, social);
    assert.equal(meta.twitter?.title, social);
    assert.equal(meta.description, entry.description);
    assert.equal(meta.openGraph?.description, entry.description);
    assert.equal(meta.twitter?.description, entry.description);
    assert.equal(meta.alternates?.canonical, `https://parska.pl${entry.pathname}`);
    assert.equal((meta.description ?? "").length <= 160, true);
  }

  const bartosz = SEO_COPY_OVERRIDES["/standuper/bartosz-gajda"];
  assert.equal(bartosz?.title, bartoszTitle);
  assert.equal(bartosz?.description, bartoszDescription);
  const bartoszGenerated = personDocumentTitle("Bartosz Gajda", 51);
  const bartoszCopy = withSeoCopyOverride(
    "/standuper/bartosz-gajda",
    bartoszGenerated,
    "Bio Bartosza nie zast\u0119puje r\u0119cznego opisu.",
  );
  assert.equal(bartoszCopy.title, bartoszTitle);
  assert.equal(bartoszCopy.description, bartoszDescription);
  assert.notEqual(bartoszCopy.title, bartoszGenerated);
  const bartoszMeta = contentMetadata({
    title: bartoszCopy.title,
    description: bartoszCopy.description,
    fallbackDescription: "fallback",
    pathname: "/standuper/bartosz-gajda",
    openGraphType: "profile",
    preserveDescription: true,
  });
  const bartoszSocial = withSiteTitle(bartoszTitle);
  assert.equal(bartoszSocial, "Bartosz Gajda \u2014 stand-up, programy i wyst\u0119py \u2014 parska.");
  assert.equal(absoluteTitle(bartoszMeta.title), bartoszSocial);
  assert.equal(bartoszMeta.openGraph?.title, bartoszSocial);
  assert.equal(bartoszMeta.twitter?.title, bartoszSocial);
});

test("public metadata is unique, canonical, and branded once", () => {
  const profile = contentMetadata({
    title: "Abelard Giza \u2014 stand-up, nagrania i wyst\u0119py",
    description: null,
    fallbackDescription: "Nagrania, specjale, formaty i nadchodz\u0105ce wyst\u0119py: Abelard Giza w polskim stand-upie.",
    pathname: "/standuper/abelard-giza",
    openGraphType: "profile",
  });
  assert.equal(profile.title && typeof profile.title === "object" && "absolute" in profile.title
    ? profile.title.absolute
    : "", withSiteTitle("Abelard Giza \u2014 stand-up, nagrania i wyst\u0119py"));
  assert.notEqual(profile.title, HOME_TITLE);
  assert.equal(profile.alternates?.canonical, "https://parska.pl/standuper/abelard-giza");
  assert.equal(profile.openGraph?.type, "profile");
  assert.equal(profile.openGraph?.url, "https://parska.pl/standuper/abelard-giza");
  assert.equal(profile.description?.includes("Abelard Giza"), true);

  const pageTwo = contentMetadata({
    title: "Specjale stand-up \u2014 pe\u0142ne programy",
    description: "Pe\u0142nometra\u017cowe programy stand-upowe.",
    fallbackDescription: "Pe\u0142nometra\u017cowe programy stand-upowe.",
    pathname: "/specjale",
    page: 2,
  });
  assert.equal(pageTwo.alternates?.canonical, "https://parska.pl/specjale?page=2");
  assert.equal(String(pageTwo.title && typeof pageTwo.title === "object" && "absolute" in pageTwo.title ? pageTwo.title.absolute : "").includes(HOME_TITLE), false);
});

test("utility pages are noindex and the sitemap drops them", () => {
  const search = noindexMetadata("Szukaj", "/szukaj");
  assert.deepEqual(search.robots, {
    index: false,
    follow: false,
    googleBot: { index: false, follow: false },
  });
  const policy = robotsPolicy();
  assert.deepEqual(policy.sitemap, [
    "https://parska.pl/sitemap.xml",
    "https://parska.pl/sitemap-video.xml",
  ]);
  assert.equal(policy.host, "https://parska.pl");
  assert.deepEqual(policy.rules[0]?.disallow, [...ROBOTS_DISALLOW]);
  for (const path of ["/admin", "/zaloguj", "/ulubione", "/szukaj", "/zglos", "/open-mic/dodaj", "/debug"]) {
    assert.equal(ROBOTS_DISALLOW.includes(path as (typeof ROBOTS_DISALLOW)[number]), true);
  }

  const people = Array.from({ length: 3 }, (_, index) => `osoba-${index}`);
  const shows = ["litosci", "wahanie", "../admin", "Open Mic", "ulubione"];
  const entries = buildSitemap([...people, "osoba-0", ""], shows);
  const urls = entries.map((entry) => entry.url);
  assert.equal(urls[0], "https://parska.pl/");
  assert.equal(urls.includes("https://parska.pl/open-mic"), true);
  assert.equal(urls.includes("https://parska.pl/standuper/osoba-0"), true);
  assert.equal(urls.filter((url) => url === "https://parska.pl/standuper/osoba-0").length, 1);
  assert.equal(urls.includes("https://parska.pl/format/litosci"), true);
  assert.equal(urls.includes("https://parska.pl/format/wahanie"), true);
  assert.equal(urls.includes("https://parska.pl/format/ulubione"), true);
  assert.equal(urls.includes("https://parska.pl/ulubione"), false);
  const withSpecials = buildSitemap(people, shows, [
    { slug: "abelard-giza-wentyl-2026", lastModified: "2026-01-02T00:00:00.000Z" },
    "abelard-giza-wentyl-2026",
    "dodaj",
    "page",
    "../admin",
  ]);
  const specialUrls = withSpecials.map((entry) => entry.url);
  assert.equal(specialUrls.includes("https://parska.pl/specjale/abelard-giza-wentyl-2026"), true);
  assert.equal(specialUrls.filter((url) => url.endsWith("/abelard-giza-wentyl-2026")).length, 1);
  assert.equal(specialUrls.includes("https://parska.pl/specjale/dodaj"), false);
  assert.equal(specialUrls.includes("https://parska.pl/specjale/page"), false);
  assert.equal(specialUrls.includes("https://parska.pl/ulubione"), false);
  const special = withSpecials.find((entry) => entry.url.endsWith("/abelard-giza-wentyl-2026"));
  assert.equal(special?.changeFrequency, "weekly");
  assert.equal(special?.priority, 0.7);
  assert.equal(special?.lastModified, "2026-01-02T00:00:00.000Z");
  assert.equal(urls.includes("https://parska.pl/open-mic/dodaj"), false);
  assert.equal(urls.some((url) => url.includes("www.") || url.includes("?")), false);
  assert.equal(isBlockedSitemapPath("/ulubione"), true);
  assert.equal(isBlockedSitemapPath("/open-mic"), false);
  assert.deepEqual(
    SITEMAP_STATIC_PATHS,
    [
      "/",
      "/standup",
      "/specjale",
      "/specjale/2026",
      "/specjale/najlepsze",
      "/formaty",
      "/wywiady",
      "/shorts",
      "/kulisy",
      "/roast",
      "/standuperzy",
      "/standuperki",
      "/trasy",
      "/rankingi",
      "/nostalgia",
      "/open-mic",
      "/polityka-prywatnosci",
      "/regulamin",
      "/cookies",
    ],
  );
});

test("public content pages declare their own metadata", () => {
  const pages = [
    "app/standuper/[slug]/page.tsx",
    "app/format/[slug]/screen.tsx",
    "app/standuperzy/page.tsx",
    "app/formaty/page.tsx",
    "app/standup/screen.tsx",
    "app/specjale/screen.tsx",
    "app/specjale/2026/page.tsx",
    "app/specjale/najlepsze/page.tsx",
    "app/standuperki/page.tsx",
    "app/wywiady/screen.tsx",
    "app/kulisy/screen.tsx",
    "app/roast/screen.tsx",
    "app/shorts/screen.tsx",
    "app/trasy/screen.tsx",
    "app/trasy/[miasto]/screen.tsx",
    "app/wystep/[id]/page.tsx",
    "app/nostalgia/page.tsx",
    "app/rankingi/screen.tsx",
    "app/open-mic/screen.tsx",
    "app/open-mic/[miasto]/page.tsx",
  ];
  for (const path of pages) {
    const source = readFileSync(new URL("../" + path, import.meta.url), "utf8");
    assert.match(source, /contentMetadata\(/);
    assert.doesNotMatch(source, /parska\. \\u2014 polski stand-up w jednym miejscu/);
  }
  for (const path of [
    "app/szukaj/page.tsx",
    "app/zaloguj/page.tsx",
    "app/zglos/page.tsx",
    "app/open-mic/dodaj/page.tsx",
    "app/ulubione/layout.tsx",
    "app/ulubione/tresci/page.tsx",
    "app/admin/layout.tsx",
  ]) {
    const source = readFileSync(new URL("../" + path, import.meta.url), "utf8");
    assert.match(source, /noindexMetadata\(/);
  }
  const missing = readFileSync(new URL("../app/not-found.tsx", import.meta.url), "utf8");
  assert.match(missing, /Nie ma takiej strony/);
  assert.match(missing, /NOINDEX_ROBOTS/);
  const dodaj = readFileSync(new URL("../app/open-mic/dodaj/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(dodaj, /openGraph:/);

  const specialPage = readFileSync(new URL("../app/specjale/[slug]/page.tsx", import.meta.url), "utf8");
  assert.match(specialPage, /contentMetadata\(/);
  assert.match(specialPage, /generateStaticParams/);
  assert.match(specialPage, /revalidate = 3600/);
  assert.match(specialPage, /notFound\(\)/);
  assert.doesNotMatch(specialPage, /autoplay/);
  assert.match(specialPage, /YoutubeClickToLoad/);
  assert.doesNotMatch(specialPage, /<iframe/);
  assert.doesNotMatch(specialPage, /youtube\.com\/embed\//);
  const data = readFileSync(new URL("./data.ts", import.meta.url), "utf8");
  assert.match(data, /EXCLUDED_SPECIAL_ITEM_ID/);
  assert.match(data, /\.neq\("id", EXCLUDED_SPECIAL_ITEM_ID\)/);
});

test("special titles name the performer once and paid pages are not videos", () => {
  assert.equal(
    specialDocumentTitle("Abelard Giza — Wentyl (2026)", [{ name: "Abelard Giza" }]),
    "Abelard Giza — Wentyl (2026) — specjal stand-up",
  );
  assert.equal(
    specialDocumentTitle("Wentyl (2026)", [{ name: "Abelard Giza" }, { name: "Rafał Pacześ" }]),
    "Wentyl (2026) — Abelard Giza, Rafał Pacześ — specjal stand-up",
  );
  assert.equal(
    specialDocumentTitle("Składanka", [{ name: "Ala" }, { name: "Bartek" }, { name: "Celina" }]),
    "Składanka — Ala i inni — specjal stand-up",
  );
  assert.equal(specialDocumentTitle("Składanka", []), "Składanka — specjal stand-up");
  assert.equal(
    specialFallbackDescription([{ name: "Abelard Giza" }], true),
    "Pełny program stand-up: Abelard Giza. Płatny VOD — link do zakupu na parska.",
  );
  assert.equal(
    specialFallbackDescription([], false),
    "Pełny program stand-up. Oglądaj na parska.",
  );
  assert.equal(
    specialLastModified("2025-03-21T00:00:00.000Z", "2026-01-02T00:00:00.000Z"),
    "2026-01-02T00:00:00.000Z",
  );

  const paid = contentMetadata({
    title: specialDocumentTitle("Abelard Giza — Wentyl (2026)", [{ name: "Abelard Giza" }]),
    description: null,
    fallbackDescription: specialFallbackDescription([{ name: "Abelard Giza" }], true),
    pathname: "/specjale/abelard-giza-wentyl-2026",
    openGraphType: "website",
    image: "https://abelardgiza.pl/wentyl.jpg",
  });
  assert.equal(paid.openGraph?.type, "website");
  assert.equal(paid.alternates?.canonical, "https://parska.pl/specjale/abelard-giza-wentyl-2026");
  assert.equal(paid.description?.includes("Płatny VOD"), true);
  const images = paid.openGraph?.images;
  assert.equal(Array.isArray(images) ? images.length : 0, 1);
  const imageUrl = Array.isArray(images) ? images[0] : images;
  assert.equal(typeof imageUrl === "object" && imageUrl && "url" in imageUrl ? imageUrl.url : "", "https://abelardgiza.pl/wentyl.jpg");
  assert.equal(JSON.stringify(images).includes("og-default.png"), false);
  assert.equal(paid.openGraph && "videos" in paid.openGraph ? paid.openGraph.videos : undefined, undefined);

  const free = contentMetadata({
    title: "Piniata — specjal stand-up",
    description: "Opis programu.",
    fallbackDescription: "Pełny program stand-up.",
    pathname: "/specjale/piniata",
    openGraphType: "video.other",
    image: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
    videoId: "abcdefghijk",
  });
  assert.equal(free.openGraph?.type, "video.other");
  assert.equal(free.description, "Opis programu.");
  assert.deepEqual(free.openGraph && "videos" in free.openGraph ? free.openGraph.videos : undefined, [
    {
      url: "https://www.youtube.com/embed/abcdefghijk",
      secureUrl: "https://www.youtube.com/embed/abcdefghijk",
      type: "text/html",
      width: OG_VIDEO_WIDTH,
      height: OG_VIDEO_HEIGHT,
    },
  ]);
  assert.equal(OG_VIDEO_WIDTH, 1280);
  assert.equal(OG_VIDEO_HEIGHT, 720);
  const freeImages = free.openGraph?.images;
  const freeImage = Array.isArray(freeImages) ? freeImages[0] : freeImages;
  assert.equal(
    typeof freeImage === "object" && freeImage && "url" in freeImage ? freeImage.url : "",
    "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg",
  );

  const websiteWithId = contentMetadata({
    title: "Wentyl",
    description: "Płatny.",
    fallbackDescription: "Płatny.",
    pathname: "/specjale/abelard-giza-wentyl-2026",
    openGraphType: "website",
    videoId: "abcdefghijk",
  });
  assert.equal(websiteWithId.openGraph?.type, "website");
  assert.equal(
    websiteWithId.openGraph && "videos" in websiteWithId.openGraph ? websiteWithId.openGraph.videos : undefined,
    undefined,
  );

  const videoWithoutId = contentMetadata({
    title: "Piniata — specjal stand-up",
    description: "Opis programu.",
    fallbackDescription: "Pełny program stand-up.",
    pathname: "/specjale/piniata",
    openGraphType: "video.other",
  });
  assert.equal(
    videoWithoutId.openGraph && "videos" in videoWithoutId.openGraph ? videoWithoutId.openGraph.videos : undefined,
    undefined,
  );
});

test("homepage and imageless listings use the default Open Graph card", () => {
  assert.equal(HOME_TITLE, "parska. \u2014 polski stand-up w jednym miejscu");
  assert.equal(
    HOME_DESCRIPTION,
    "Wyst\u0119py, nagrania i open miki polskiego stand-upu w jednym miejscu.",
  );
  assert.deepEqual(OG_DEFAULT_IMAGE, {
    url: "/og-default.png",
    width: 1200,
    height: 630,
    alt: "parska. \u2014 ca\u0142y polski stand-up w jednym miejscu",
  });

  const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /title:\s*HOME_TITLE/);
  assert.match(layout, /description:\s*HOME_DESCRIPTION/);
  assert.match(layout, /openGraph:\s*\{[\s\S]*?images:\s*\[OG_DEFAULT_IMAGE\]/);
  assert.match(layout, /twitter:\s*\{[\s\S]*?card:\s*"summary_large_image"[\s\S]*?images:\s*\[OG_DEFAULT_IMAGE\]/);

  const notFound = readFileSync(new URL("../app/not-found.tsx", import.meta.url), "utf8");
  assert.match(notFound, /images:\s*\[OG_DEFAULT_IMAGE\]/);

  for (const pathname of ["/specjale", "/trasy", "/open-mic", "/trasy/warszawa", "/formaty", "/rankingi", "/nostalgia"]) {
    const listing = contentMetadata({
      title: "Listing",
      description: "Opis listingu.",
      fallbackDescription: "Opis listingu.",
      pathname,
    });
    assert.deepEqual(listing.openGraph?.images, [OG_DEFAULT_IMAGE]);
    assert.deepEqual(listing.twitter?.images, [OG_DEFAULT_IMAGE]);
    assert.equal(listing.twitter?.card, "summary_large_image");
    assert.equal(listing.openGraph && "videos" in listing.openGraph ? listing.openGraph.videos : undefined, undefined);
  }

  for (const image of [null, undefined, "", "   "]) {
    const blank = contentMetadata({
      title: "Formaty",
      description: null,
      fallbackDescription: "Formaty.",
      pathname: "/formaty",
      image,
    });
    assert.deepEqual(blank.openGraph?.images, [OG_DEFAULT_IMAGE]);
    assert.deepEqual(blank.twitter?.images, [OG_DEFAULT_IMAGE]);
  }

  const portrait = contentMetadata({
    title: "Abelard Giza \u2014 stand-up, nagrania i wyst\u0119py",
    description: null,
    fallbackDescription: "Nagrania.",
    pathname: "/standuper/abelard-giza",
    image: "https://i.ytimg.com/vi/abc/hqdefault.jpg",
  });
  assert.deepEqual(portrait.openGraph?.images, [{ url: "https://i.ytimg.com/vi/abc/hqdefault.jpg" }]);
  assert.deepEqual(portrait.twitter?.images, [{ url: "https://i.ytimg.com/vi/abc/hqdefault.jpg" }]);

  const poster = contentMetadata({
    title: "Wyst\u0119p",
    description: null,
    fallbackDescription: "Wyst\u0119p.",
    pathname: "/wystep/1033",
    image: "/plakaty/wentyl.jpg",
  });
  assert.deepEqual(poster.openGraph?.images, [{ url: "https://parska.pl/plakaty/wentyl.jpg" }]);
  assert.deepEqual(poster.twitter?.images, [{ url: "https://parska.pl/plakaty/wentyl.jpg" }]);
  assert.equal(JSON.stringify(poster.openGraph?.images).includes("og-default.png"), false);

  const hidden = noindexMetadata("Szukaj", "/szukaj");
  assert.equal(hidden.openGraph?.images, undefined);
  assert.equal(hidden.twitter?.images, undefined);
});

test("sitemap lists city landings and event leaves, not filter queries", () => {
  const entries = buildSitemap(["kacper-rucinski"], ["litosci"], [], [1033, 1033, 0, 1574]);
  const urls = entries.map((entry) => entry.url);
  assert.equal(urls.includes("https://parska.pl/trasy/krakow"), true);
  assert.equal(urls.includes("https://parska.pl/trasy/lodz"), true);
  assert.equal(urls.includes("https://parska.pl/trasy/gdansk"), true);
  assert.equal(urls.includes("https://parska.pl/trasy/bialystok"), true);
  assert.equal(urls.includes("https://parska.pl/trasy/lublin"), true);
  assert.equal(urls.includes("https://parska.pl/trasy/olsztyn"), true);
  assert.equal(urls.includes("https://parska.pl/trasy/czestochowa"), true);
  assert.equal(urls.includes("https://parska.pl/trasy/zielona-gora"), true);
  assert.equal(urls.includes("https://parska.pl/trasy/katowice"), true);
  assert.equal(urls.includes("https://parska.pl/wystep/1033"), true);
  assert.equal(urls.includes("https://parska.pl/wystep/1574"), true);
  assert.equal(urls.filter((url) => url === "https://parska.pl/wystep/1033").length, 1);
  assert.equal(urls.includes("https://parska.pl/wystep/0"), false);
  assert.equal(urls.some((url) => url.includes("?") || url.includes("miasto=")), false);
  const event = entries.find((entry) => entry.url.endsWith("/wystep/1033"));
  assert.equal(event?.changeFrequency, "daily");
  assert.equal(event?.priority, 0.5);
  const city = entries.find((entry) => entry.url.endsWith("/trasy/krakow"));
  assert.equal(city?.changeFrequency, "weekly");
  assert.equal(city?.priority, 0.7);

  const trasy = readFileSync(new URL("../app/trasy/screen.tsx", import.meta.url), "utf8");
  const cityPage = readFileSync(new URL("../app/trasy/[miasto]/screen.tsx", import.meta.url), "utf8");
  const profile = readFileSync(new URL("../app/standuper/[slug]/page.tsx", import.meta.url), "utf8");
  const home = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  const leaf = readFileSync(new URL("../app/wystep/[id]/page.tsx", import.meta.url), "utf8");
  for (const source of [trasy, cityPage, profile]) {
    assert.equal(source.includes("eventPageGraph"), false);
    assert.equal(source.includes("eventNode"), false);
  }
  assert.match(home, /homePageGraph/);
  assert.doesNotMatch(home, /SearchAction/);
  assert.match(leaf, /eventPageGraph/);
  assert.match(leaf, /revalidate = 1800/);
  assert.match(leaf, /ticketCtaLabel\(primary\.link\.ticket_provider, primary\.href\)/);
  assert.doesNotMatch(leaf, /<span>\{providerLabel\(primary/);
  assert.match(cityPage, /cityPageGraph/);
  assert.match(cityPage, /hideCityChips/);
  assert.doesNotMatch(cityPage, /description:\s*"/);
});
