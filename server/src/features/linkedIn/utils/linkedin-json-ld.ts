export type JsonLdRecord = Record<string, unknown>;

export function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#([0-9]+);/g, (_match, decimal: string) =>
      String.fromCodePoint(Number.parseInt(decimal, 10)),
    );
}

export function getHtmlAttribute(
  tag: string,
  attributeName: string,
): string | null {
  const pattern = new RegExp(
    `${attributeName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`,
    "i",
  );
  const match = tag.match(pattern);
  const value = match?.[1] ?? match?.[2] ?? match?.[3];
  return value ? decodeHtmlEntities(value).trim() : null;
}

export function extractMetaContent(
  html: string,
  names: string[],
): string | null {
  const wantedNames = new Set(names.map((name) => name.toLowerCase()));
  const metaRegex = /<meta\b[^>]*>/gi;
  for (const match of html.matchAll(metaRegex)) {
    const tag = match[0] ?? "";
    const name =
      getHtmlAttribute(tag, "property") ?? getHtmlAttribute(tag, "name");
    if (!name || !wantedNames.has(name.toLowerCase())) {
      continue;
    }
    const content = getHtmlAttribute(tag, "content");
    if (content) {
      return content;
    }
  }

  return null;
}

export function extractJsonLdScriptBodies(html: string): string[] {
  const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  const bodies: string[] = [];
  for (const match of html.matchAll(scriptRegex)) {
    const attributes = match[1] ?? "";
    const type = getHtmlAttribute(attributes, "type");
    if (type?.toLowerCase() !== "application/ld+json") {
      continue;
    }
    const body = match[2]?.trim();
    if (body) {
      bodies.push(body);
    }
  }
  return bodies;
}

export function parseJsonLdBodies(bodies: string[]): {
  parsed: unknown[];
  malformedCount: number;
} {
  const parsed: unknown[] = [];
  let malformedCount = 0;

  for (const body of bodies) {
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(body.replace(/^\uFEFF/, ""));
    } catch {
      try {
        parsedBody = JSON.parse(
          decodeHtmlEntities(body).replace(/^\uFEFF/, ""),
        );
      } catch {
        parsedBody = null;
      }
    }

    if (parsedBody == null) {
      malformedCount += 1;
    } else {
      parsed.push(parsedBody);
    }
  }

  return { parsed, malformedCount };
}

export function isRecord(value: unknown): value is JsonLdRecord {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

export function flattenJsonLdNodes(value: unknown): JsonLdRecord[] {
  if (Array.isArray(value)) {
    return value.flatMap(flattenJsonLdNodes);
  }

  if (!isRecord(value)) {
    return [];
  }

  return [
    value,
    ...flattenJsonLdNodes(value["@graph"]),
    ...flattenJsonLdNodes(value.mainEntity),
    ...flattenJsonLdNodes(value.hasPart),
  ];
}

export function hasJsonLdType(value: unknown, typeName: string): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => hasJsonLdType(item, typeName));
  }
  return (
    typeof value === "string" && value.toLowerCase() === typeName.toLowerCase()
  );
}

export function getStringField(
  record: JsonLdRecord,
  field: string,
): string | null {
  const value = record[field];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function getNumberField(
  record: JsonLdRecord,
  field: string,
): number | null {
  const value = record[field];
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number.parseInt(value.replace(/,/g, ""), 10);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function getFirstStringFromValue(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const nested = getFirstStringFromValue(item);
      if (nested) {
        return nested;
      }
    }
  }
  if (isRecord(value)) {
    for (const field of ["url", "contentUrl", "embedUrl", "thumbnailUrl"]) {
      const fieldValue = getFirstStringFromValue(value[field]);
      if (fieldValue) {
        return fieldValue;
      }
    }
  }
  return null;
}
