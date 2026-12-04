import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  CONSENT_CHANGED_EVENT,
  CONSENT_STORAGE_KEY,
  OPEN_CONSENT_EVENT,
  acceptAllConsent,
  hasConsent,
  openConsentSettings,
  rejectOptionalConsent,
  saveConsent,
} from "./consent.ts";
import { emptyLibrary, type LibraryLists } from "./library-sync.ts";
import { memoryStore, readLibrary, writeLibrary, type KeyValueStore } from "./library-storage.ts";
import {
  applyWatchLaterConsent,
  cancelWatchLaterConsent,
  commitConsentChoice,
  noteExternalConsentChange,
  requestWatchLaterConsent,
  saveFunctionalForWatchLater,
  takeGrantedWatchLaterId,
  watchLaterGrantVisible,
  watchLaterNeedsConsent,
} from "./watch-later-consent.ts";

const NOW = Date.parse("2026-12-04T12:00:00.000Z");

type Order = "banner-first" | "provider-first";

function withBrowser(run: (store: KeyValueStore) => void): void {
  const store = memoryStore();
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const documentCookie: string[] = [];
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  Object.assign(globalThis, {
    window: { localStorage: store, location: { protocol: "https:" } },
    document: {
      get cookie() {
        return documentCookie.join("; ");
      },
      set cookie(value: string) {
        documentCookie.push(value);
      },
      addEventListener(type: string, listener: (event: Event) => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(listener);
        listeners.set(type, set);
      },
      removeEventListener(type: string, listener: (event: Event) => void) {
        listeners.get(type)?.delete(listener);
      },
      dispatchEvent(event: Event) {
        for (const listener of listeners.get(event.type) ?? []) listener(event);
        return true;
      },
    },
  });
  cancelWatchLaterConsent();
  try {
    run(store);
  } finally {
    cancelWatchLaterConsent();
    if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else globalThis.window = originalWindow;
    if (originalDocument === undefined) delete (globalThis as { document?: unknown }).document;
    else globalThis.document = originalDocument;
  }
}

/**
 * Banner listener then library listener, or the reverse.
 * The banner runs noteExternalConsentChange; the library applies a granted id
 * to the same list the Do obejrzenia button reads (`later.includes`).
 */
function track(store: KeyValueStore, order: Order): { lists: () => LibraryLists; pressed: (itemId: number) => boolean } {
  let lists = emptyLibrary();
  const banner = () => {
    noteExternalConsentChange();
  };
  const provider = () => {
    const pendingId = takeGrantedWatchLaterId();
    const functional = hasConsent("functional");
    const base = functional ? readLibrary(store) : emptyLibrary();
    lists = applyWatchLaterConsent(base, pendingId);
    if (functional) writeLibrary(store, lists);
  };
  if (order === "banner-first") {
    document.addEventListener(CONSENT_CHANGED_EVENT, banner);
    document.addEventListener(CONSENT_CHANGED_EVENT, provider);
  } else {
    document.addEventListener(CONSENT_CHANGED_EVENT, provider);
    document.addEventListener(CONSENT_CHANGED_EVENT, banner);
  }
  return {
    lists: () => lists,
    pressed: (itemId: number) => lists.later.includes(itemId),
  };
}

test("accepting functional consent adds the video once, with no second click", () => {
  withBrowser((store) => {
    let opens = 0;
    document.addEventListener(OPEN_CONSENT_EVENT, () => {
      opens += 1;
    });
    const view = track(store, "banner-first");
    assert.equal(watchLaterNeedsConsent(false), true);

    requestWatchLaterConsent(42);
    assert.equal(opens, 1);
    assert.equal(view.pressed(42), false);

    commitConsentChoice(() => {
      acceptAllConsent(NOW);
    });

    assert.deepEqual(view.lists().later, [42]);
    assert.equal(view.pressed(42), true);
    assert.equal(watchLaterNeedsConsent(false), false);
    assert.deepEqual(readLibrary(store).later, [42]);
    assert.equal(opens, 1);

    commitConsentChoice(() => {
      acceptAllConsent(NOW + 1000);
    });
    assert.deepEqual(view.lists().later, [42]);
    assert.deepEqual(readLibrary(store).later, [42]);
  });
});

test("the same add survives the library listener running before the banner", () => {
  withBrowser((store) => {
    const view = track(store, "provider-first");
    requestWatchLaterConsent(7);
    commitConsentChoice(() => {
      saveConsent({ functional: true, analytics: false, embeds: false }, NOW);
    });
    assert.equal(view.pressed(7), true);
    assert.equal(hasConsent("analytics"), false);
    assert.equal(hasConsent("functional"), true);
    assert.deepEqual(readLibrary(store).later, [7]);
  });
});

test("saving functional consent puts the new video ahead of ones already stored", () => {
  withBrowser((store) => {
    writeLibrary(store, { ...emptyLibrary(), later: [9, 4] });
    const view = track(store, "banner-first");
    requestWatchLaterConsent(5);
    commitConsentChoice(() => {
      saveConsent({ functional: true, analytics: false, embeds: true }, NOW);
    });
    assert.deepEqual(view.lists().later, [5, 9, 4]);
    assert.equal(view.pressed(5), true);
    assert.equal(hasConsent("analytics"), false);
  });
});

test("a choice that leaves functional off drops the video and does not replay it", () => {
  withBrowser((store) => {
    const view = track(store, "banner-first");
    requestWatchLaterConsent(8);
    commitConsentChoice(() => {
      saveConsent({ functional: false, analytics: true, embeds: false }, NOW);
    });
    assert.equal(view.pressed(8), false);
    assert.equal(hasConsent("functional"), false);
    assert.equal(hasConsent("analytics"), true);
    assert.deepEqual(readLibrary(store).later, []);

    commitConsentChoice(() => {
      acceptAllConsent(NOW + 1000);
    });
    assert.equal(view.pressed(8), false);
    assert.deepEqual(readLibrary(store).later, []);
  });
});

test("rejecting optional cookies drops the pending video", () => {
  withBrowser((store) => {
    const view = track(store, "banner-first");
    requestWatchLaterConsent(3);
    requestWatchLaterConsent(11);
    commitConsentChoice(() => {
      rejectOptionalConsent(NOW);
    });
    assert.equal(view.pressed(3), false);
    assert.equal(view.pressed(11), false);
    assert.equal(watchLaterNeedsConsent(false), true);

    commitConsentChoice(() => {
      acceptAllConsent(NOW + 1000);
    });
    assert.equal(view.pressed(11), false);
  });
});

test("closing the prompt drops the pending video", () => {
  withBrowser((store) => {
    const view = track(store, "banner-first");
    requestWatchLaterConsent(6);
    cancelWatchLaterConsent();
    assert.equal(view.pressed(6), false);

    commitConsentChoice(() => {
      acceptAllConsent(NOW);
    });
    assert.equal(view.pressed(6), false);
    assert.deepEqual(readLibrary(store).later, []);
    assert.equal(watchLaterNeedsConsent(false), false);
  });
});

test("an unrelated consent write does not add the armed video", () => {
  withBrowser((store) => {
    const view = track(store, "banner-first");
    requestWatchLaterConsent(15);
    saveConsent({ functional: false, analytics: false, embeds: true }, NOW);
    assert.equal(view.pressed(15), false);

    commitConsentChoice(() => {
      saveConsent({ functional: true, analytics: false, embeds: true }, NOW + 1000);
    });
    assert.equal(view.pressed(15), false);
  });
});

test("only the latest armed video is added when the visitor accepts", () => {
  withBrowser((store) => {
    const view = track(store, "banner-first");
    requestWatchLaterConsent(1);
    requestWatchLaterConsent(2);
    commitConsentChoice(() => {
      acceptAllConsent(NOW);
    });
    assert.deepEqual(view.lists().later, [2]);
    assert.equal(view.pressed(1), false);
    assert.equal(view.pressed(2), true);
  });
});

test("Włącz i dodaj do listy sets functional, leaves analytics as stored, and adds the video", () => {
  withBrowser((store) => {
    saveConsent({ functional: false, analytics: true, embeds: false }, NOW);
    const view = track(store, "banner-first");
    requestWatchLaterConsent(21);

    commitConsentChoice(() => {
      saveFunctionalForWatchLater(NOW + 1000);
    });

    assert.equal(hasConsent("functional"), true);
    assert.equal(hasConsent("analytics"), true);
    assert.equal(hasConsent("embeds"), false);
    assert.equal(hasConsent("marketing"), false);
    const saved = JSON.parse(store.getItem(CONSENT_STORAGE_KEY) ?? "{}") as { marketing?: boolean };
    assert.equal(saved.marketing, false);
    assert.equal(view.pressed(21), true);
    assert.deepEqual(readLibrary(store).later, [21]);

    commitConsentChoice(() => {
      saveFunctionalForWatchLater(NOW + 2000);
    });
    assert.deepEqual(view.lists().later, [21]);
    assert.deepEqual(readLibrary(store).later, [21]);
  });

  withBrowser((store) => {
    saveConsent({ functional: false, analytics: false, embeds: true }, NOW);
    const view = track(store, "provider-first");
    requestWatchLaterConsent(21);
    commitConsentChoice(() => {
      saveFunctionalForWatchLater(NOW + 1000);
    });
    assert.equal(hasConsent("functional"), true);
    assert.equal(hasConsent("analytics"), false);
    assert.equal(hasConsent("embeds"), true);
    assert.equal(view.pressed(21), true);
    assert.deepEqual(readLibrary(store).later, [21]);
  });
});

test("Włącz i dodaj do listy leaves analytics and embeds off when nothing is stored", () => {
  withBrowser((store) => {
    const view = track(store, "banner-first");
    requestWatchLaterConsent(21);
    commitConsentChoice(() => {
      saveFunctionalForWatchLater(NOW);
    });
    assert.equal(hasConsent("functional"), true);
    assert.equal(hasConsent("analytics"), false);
    assert.equal(hasConsent("embeds"), false);
    assert.equal(hasConsent("marketing"), false);
    assert.equal(view.pressed(21), true);
    assert.deepEqual(readLibrary(store).later, [21]);
  });
});

test("the grant button is offered only when settings open from a pending watch-later add", () => {
  withBrowser(() => {
    const details: unknown[] = [];
    document.addEventListener(OPEN_CONSENT_EVENT, (event) => {
      details.push(event instanceof CustomEvent ? event.detail : undefined);
    });

    openConsentSettings();
    assert.equal(watchLaterGrantVisible(details.at(-1)), false);

    requestWatchLaterConsent(9);
    assert.equal(watchLaterGrantVisible(details.at(-1)), true);

    openConsentSettings();
    assert.equal(watchLaterGrantVisible(details.at(-1)), false);

    cancelWatchLaterConsent();
    assert.equal(watchLaterGrantVisible({ watchLater: true }), false);
  });
});

test("the button, banner, and library wire the pending functional consent add", () => {
  const button = readFileSync(new URL("../app/components/WatchLaterButton.tsx", import.meta.url), "utf8");
  const banner = readFileSync(new URL("../app/components/ConsentBanner.tsx", import.meta.url), "utf8");
  const provider = readFileSync(new URL("../app/components/LibraryProvider.tsx", import.meta.url), "utf8");

  assert.match(button, /watchLaterNeedsConsent\(library\.signedIn\)/);
  assert.match(button, /requestWatchLaterConsent\(itemId\)/);
  assert.match(button, /library\.later\.includes\(itemId\)/);
  assert.doesNotMatch(button, /openConsentSettings\(\)/);

  assert.match(banner, /commitConsentChoice\(\(\) => \{\s*acceptAllConsent\(\);/);
  assert.match(banner, /commitConsentChoice\(\(\) => \{\s*rejectOptionalConsent\(\);/);
  assert.match(banner, /commitConsentChoice\(\(\) => \{\s*saveConsent\(toggles\);/);
  assert.match(banner, /commitConsentChoice\(\(\) => \{\s*saveFunctionalForWatchLater\(\);/);
  assert.match(banner, /setOfferWatchLaterGrant\(watchLaterGrantVisible\(event instanceof CustomEvent \? event\.detail : undefined\)\)/);
  assert.match(banner, /showWatchLaterGrant=\{offerWatchLaterGrant\}/);
  assert.match(banner, /setOfferWatchLaterGrant\(false\);\s*setLayer\("settings"\)/);
  assert.match(banner, /setToggles\(togglesFrom\(getConsent\(\)\)\)/);
  assert.doesNotMatch(banner, /functional:\s*true/);
  assert.match(banner, /cancelWatchLaterConsent\(\)/);
  assert.match(banner, /noteExternalConsentChange\(\)/);

  const actions = readFileSync(new URL("../app/components/ConsentSettingsActions.tsx", import.meta.url), "utf8");
  assert.match(actions, /\{showWatchLaterGrant \? \([\s\S]*Włącz i dodaj do listy/);
  assert.match(actions, /Zapisz wybór/);
  assert.match(actions, /className=\{consentChoiceButton\}/);
  assert.match(actions, /style=\{consentChoiceStyle\}/);

  const cookies = readFileSync(new URL("../app/components/CookieSettingsButton.tsx", import.meta.url), "utf8");
  const heart = readFileSync(new URL("../app/components/HeartButton.tsx", import.meta.url), "utf8");
  assert.match(cookies, /openConsentSettings\(\)/);
  assert.doesNotMatch(cookies, /watchLater/);
  assert.match(heart, /openConsentSettings\(\)/);
  assert.doesNotMatch(heart, /watchLater/);

  assert.match(provider, /const pendingId = takeGrantedWatchLaterId\(\)/);
  assert.match(provider, /commit\(applyWatchLaterConsent\(snapshotRef\.current, pendingId\)\)/);
  assert.match(provider, /commit\(applyWatchLaterConsent\(base, pendingId\)\)/);
});
