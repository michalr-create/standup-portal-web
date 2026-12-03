import assert from "node:assert/strict";
import { test } from "node:test";
import { openMicDateHeading } from "./openMicDateHeading.ts";

test("equal labels produce no subtitle", () => {
  assert.deepEqual(openMicDateHeading("Niedziela na wesoło", "Niedziela na wesoło"), {
    heading: "Niedziela na wesoło",
    subtitle: null,
  });
  assert.deepEqual(openMicDateHeading("Niedziela na wesoło", "  niedziela   na   wesoło "), {
    heading: "Niedziela na wesoło",
    subtitle: null,
  });
  assert.deepEqual(openMicDateHeading("Łódź Open Mic", "łódź open mic"), {
    heading: "Łódź Open Mic",
    subtitle: null,
  });
  assert.deepEqual(openMicDateHeading("Big Mic – Warsaw Stand-up", null), {
    heading: "Big Mic – Warsaw Stand-up",
    subtitle: null,
  });
  assert.deepEqual(openMicDateHeading("Big Mic – Warsaw Stand-up", "   "), {
    heading: "Big Mic – Warsaw Stand-up",
    subtitle: null,
  });
});

test("a different ticket title is the subtitle", () => {
  assert.deepEqual(openMicDateHeading("Big Mic – Warsaw Stand-up", "Warsaw Stand-up"), {
    heading: "Big Mic – Warsaw Stand-up",
    subtitle: "Warsaw Stand-up",
  });
  assert.deepEqual(openMicDateHeading("Big Mic – Warsaw Stand-up", "  Warsaw Stand-up  "), {
    heading: "Big Mic – Warsaw Stand-up",
    subtitle: "Warsaw Stand-up",
  });
});

test("a missing cycle uses the date title as the heading", () => {
  assert.deepEqual(openMicDateHeading(null, "Warsaw Stand-up"), {
    heading: "Warsaw Stand-up",
    subtitle: null,
  });
  assert.deepEqual(openMicDateHeading(undefined, "Warsaw Stand-up"), {
    heading: "Warsaw Stand-up",
    subtitle: null,
  });
  assert.deepEqual(openMicDateHeading("   ", "Warsaw Stand-up"), {
    heading: "Warsaw Stand-up",
    subtitle: null,
  });
  assert.deepEqual(openMicDateHeading(null, null), {
    heading: "Open mic",
    subtitle: null,
  });
  assert.deepEqual(openMicDateHeading(undefined, "  "), {
    heading: "Open mic",
    subtitle: null,
  });
});
