import { getFunctionsUrl } from "@/features/core/utils/api-url";

export function getEmojiDataBaseUrl(): string {
  return `${getFunctionsUrl().replace(/\/$/, "")}/emoji-data`;
}
