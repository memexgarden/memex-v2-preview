import {
  normalizeNamedEntityText,
  type NamedEntityQueryMention,
} from "./types";

export type { NamedEntityQueryMention } from "./types";

export function normalizeNamedEntityQueryMentions(
  value: unknown,
): NamedEntityQueryMention[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const mentions: NamedEntityQueryMention[] = [];
  const seen = new Set<string>();
  const seenKeys = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const raw = entry as Record<string, unknown>;
    const key = typeof raw.key === "string" ? raw.key.trim() : "";
    const text = typeof raw.text === "string" ? raw.text.trim() : "";
    const role = raw.role;
    const certainty = raw.certainty;
    if (
      !key ||
      !text ||
      (role !== "subject" && role !== "reference" && role !== "excluded") ||
      (certainty !== "likely" && certainty !== "uncertain")
    ) {
      continue;
    }
    const normalizedText = normalizeNamedEntityText(text);
    const identity = `${normalizedText}:${role}`;
    if (!normalizedText || seen.has(identity) || seenKeys.has(key)) {
      continue;
    }
    seen.add(identity);
    seenKeys.add(key);

    const kind = raw.kind;
    const canonicalNameHint =
      typeof raw.canonicalNameHint === "string"
        ? raw.canonicalNameHint.trim()
        : "";
    const anchorKeys = Array.isArray(raw.anchorKeys)
      ? Array.from(
          new Set(
            raw.anchorKeys
              .filter((key): key is string => typeof key === "string")
              .map((key) => key.trim())
              .filter(Boolean),
          ),
        )
      : [];
    mentions.push({
      key,
      text,
      role,
      certainty,
      ...(canonicalNameHint ? { canonicalNameHint } : {}),
      ...(kind === "person" ||
      kind === "organization" ||
      kind === "location" ||
      kind === "product" ||
      kind === "event" ||
      kind === "work" ||
      kind === "other"
        ? { kind }
        : {}),
      ...(anchorKeys.length > 0 ? { anchorKeys } : {}),
    });
  }
  return mentions;
}
