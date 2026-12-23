type IsReadAction = (actionId: string) => boolean;

function isReadMessage(message: unknown, isReadAction: IsReadAction): boolean {
  const { method, params } = (message ?? {}) as {
    method?: unknown;
    params?: { name?: unknown; arguments?: { actionId?: unknown } };
  };
  if (method !== "tools/call") return true;
  switch (params?.name) {
    case "discover_actions":
    case "search_memex_mentions":
      return true;
    case "read_action":
      return isReadAction(String(params.arguments?.actionId));
    default:
      return false;
  }
}

/** True when no message of the request can save data, so its caller may release it. */
export function isMcpReadRequest(
  parsedBody: unknown,
  isReadAction: IsReadAction,
): boolean {
  return Array.isArray(parsedBody)
    ? parsedBody.every((message) => isReadMessage(message, isReadAction))
    : isReadMessage(parsedBody, isReadAction);
}
