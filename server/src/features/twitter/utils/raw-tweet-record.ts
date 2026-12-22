export type RawRecord = Record<string, unknown>;

export function asRecord(value: unknown): RawRecord | null {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as RawRecord)
    : null;
}

export function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

export function getNestedValue(
  source: unknown,
  keys: string[],
): unknown | undefined {
  let current: unknown = source;
  for (const key of keys) {
    if (typeof current !== "object" || current === null) {
      return undefined;
    }
    current = (current as RawRecord)[key];
  }
  return current;
}

export function unwrapTweetNode(candidate: unknown): RawRecord | null {
  const visited = new Set<RawRecord>();
  let current = asRecord(candidate);

  while (current && !visited.has(current)) {
    visited.add(current);

    if (asRecord(current.legacy)) {
      return current;
    }

    const wrappedTweet = asRecord(current.tweet);
    if (wrappedTweet) {
      current = wrappedTweet;
      continue;
    }

    const nestedTweetResult = asRecord(
      getNestedValue(current, ["tweet_results", "result"]),
    );
    if (nestedTweetResult) {
      current = nestedTweetResult;
      continue;
    }

    const nestedResult = asRecord(current.result);
    if (nestedResult) {
      current = nestedResult;
      continue;
    }

    break;
  }

  return null;
}

export function getTweetNode(payload: unknown): RawRecord {
  const tweetNodePaths = [
    ["result", "tweetResult", "result"],
    ["result", "data", "tweetResult", "result"],
    ["data", "tweetResult", "result"],
    ["tweetResult", "result"],
  ];

  for (const path of tweetNodePaths) {
    const tweetNode = unwrapTweetNode(getNestedValue(payload, path));
    if (tweetNode) {
      return tweetNode;
    }
  }

  throw new Error("Tweet not found");
}
