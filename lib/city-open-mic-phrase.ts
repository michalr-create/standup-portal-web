export type TextRun = {
  text: string;
  href?: string;
};

function isPhraseEdge(char: string | undefined): boolean {
  if (!char) return true;
  return !/\p{L}|\p{N}/u.test(char);
}

/** First case-insensitive "open mic {city}" in the lead. Later copies stay plain text. */
export function linkOpenMicCityPhrase(
  paragraphs: readonly string[],
  cityName: string,
  href: string | null,
): TextRun[][] {
  const name = cityName.trim();
  const phrase = `open mic ${name}`;
  const needle = phrase.toLocaleLowerCase("pl");
  if (!href || !name || !needle) return paragraphs.map((text) => [{ text }]);

  let used = false;
  return paragraphs.map((paragraph) => {
    if (used) return [{ text: paragraph }];
    const haystack = paragraph.toLocaleLowerCase("pl");
    let from = 0;
    while (from < haystack.length) {
      const at = haystack.indexOf(needle, from);
      if (at < 0) break;
      const end = at + phrase.length;
      const match = paragraph.slice(at, end);
      const before = paragraph[at - 1];
      const after = paragraph[end];
      if (
        match.toLocaleLowerCase("pl") === needle &&
        isPhraseEdge(before) &&
        isPhraseEdge(after)
      ) {
        used = true;
        const runs: TextRun[] = [];
        if (at > 0) runs.push({ text: paragraph.slice(0, at) });
        runs.push({ text: match, href });
        if (end < paragraph.length) runs.push({ text: paragraph.slice(end) });
        return runs;
      }
      from = at + 1;
    }
    return [{ text: paragraph }];
  });
}
