const TRANSLATE: Record<string, string> = {
  ą: "a",
  ć: "c",
  ę: "e",
  ł: "l",
  ń: "n",
  ó: "o",
  ś: "s",
  ź: "z",
  ż: "z",
};

export function norm(value: string | null | undefined): string {
  if (!value) return "";
  let text = value.toLowerCase().replaceAll("ł", "l");
  text = text.replace(/[ąćęłńóśźż]/g, (ch) => TRANSLATE[ch] ?? ch);
  text = text.replace(/[^a-z0-9\s-]/g, " ");
  return text.replace(/\s+/g, " ").trim();
}
