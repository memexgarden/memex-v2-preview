import { getRecord, getString } from "../../core/utils/record-fields";

export function getMcpToolFailureMessage(
  item: Record<string, unknown>,
): string | undefined {
  const directError = getRecord(item.error);
  const directMessage =
    getString(directError, "message") ?? getString(item, "error");
  if (directMessage) return directMessage;

  const result = getRecord(item.result);
  const content = Array.isArray(result.content) ? result.content : [];
  for (const entry of content) {
    const message = getString(getRecord(entry), "text");
    if (message) return message;
  }
  return undefined;
}
