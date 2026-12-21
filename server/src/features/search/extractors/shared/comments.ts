import { flattenRedditCommentsText } from "@app/common/features/reddit/utils/reddit-extraction";

export function extractCommentTreeText(comments: unknown): string {
  return flattenRedditCommentsText(comments);
}
