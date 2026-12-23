export type MentionReplyTiming = {
  webhookStartedAt: number;
  targetTweetSaveStartedAt?: number;
  transcriptAvailableAt?: number;
  replyGeneratedAt?: number;
  replyPostedAt?: number;
};

export function createMentionReplyTiming(
  webhookStartedAt?: number | null,
): MentionReplyTiming {
  const startedAt = Date.now();
  return {
    webhookStartedAt:
      typeof webhookStartedAt === "number" && Number.isFinite(webhookStartedAt)
        ? webhookStartedAt
        : startedAt,
  };
}

function getDurationMs(
  startedAt?: number | null,
  endedAt?: number | null,
): number | null {
  if (
    typeof startedAt !== "number" ||
    !Number.isFinite(startedAt) ||
    typeof endedAt !== "number" ||
    !Number.isFinite(endedAt)
  ) {
    return null;
  }

  return Math.max(0, endedAt - startedAt);
}
