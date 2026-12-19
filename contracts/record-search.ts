// Search user-facing record values, not internal IDs, URLs or capture metadata.
const hiddenKey = /(?:^id$|Id$|Ids$|^uri$|^identifier$|^createdAt$|^updatedAt$|^finalizedAt$|^signatureUri$|^signatureDataUrl$|^finalJsonUri$|^width$|^height$|^version$|^formRevision$)/;
const searchable = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

export function recordSearchText(values: unknown): string {
  const parts: string[] = [];
  function walk(value: unknown) {
    if (typeof value === "string" || typeof value === "number") parts.push(String(value));
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object")
      for (const [key, item] of Object.entries(value)) if (!hiddenKey.test(key)) walk(item);
  }
  walk(values);
  return parts.map(searchable).join(" ");
}

export function matchesRecordSearch(searchText: string, query: string) {
  return query.trim().split(/\s+/).map(searchable).filter(Boolean).every((word) => searchText.includes(word));
}

// Creating a formatter takes milliseconds on Android, and lists call this for
// every record: keep a single one.
const dayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});

export function recordUpdatedDay(timestamp?: string) {
  const date = new Date(timestamp || "");
  if (Number.isNaN(date.getTime())) return "";
  const parts = dayFormat.formatToParts(date);
  return ["year", "month", "day"].map((type) => parts.find((part) => part.type === type)?.value).join("-");
}
