/** Occurrence ids. A legacy :person_id suffix is stripped so copies group as one show. */
export function providerBase(provider: string, externalId: string): string {
  const parts = (externalId || "").split(":");
  if (provider === "kupbilecik" || provider === "bilety24" || provider === "biletomat") {
    return parts[0] ?? "";
  }
  if (provider === "ebilet") {
    if (
      parts.length >= 4 &&
      /^\d+$/.test(parts[parts.length - 1] ?? "") &&
      (parts[parts.length - 2] ?? "").length === 4 &&
      /^\d+$/.test(parts[parts.length - 2] ?? "")
    ) {
      return parts.slice(0, -1).join(":");
    }
    return externalId;
  }
  if (provider === "going") {
    if (
      parts.length >= 5 &&
      (parts[1] ?? "").length === 10 &&
      parts[1]?.[4] === "-" &&
      parts.slice(-3).every((part) => /^\d+$/.test(part))
    ) {
      return parts.slice(0, -1).join(":");
    }
    if (parts.length === 2 && /^\d+$/.test(parts[0] ?? "") && /^\d+$/.test(parts[1] ?? "")) {
      return parts[0] ?? "";
    }
    return externalId;
  }
  return externalId;
}
