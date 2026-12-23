type McpToolActivity = {
  status: "completed" | "incomplete";
  summary: string;
};

export type McpToolResponse = ReturnType<typeof buildMcpResponse>;

export function buildMcpResponse(
  payload: unknown,
  activity?: McpToolActivity,
  serializedText?: string,
  privateMeta?: Record<string, unknown>,
) {
  if (activity?.status === "incomplete") {
    throw new Error(activity.summary);
  }
  const structuredContent =
    typeof payload === "object" && payload !== null
      ? (payload as Record<string, unknown>)
      : {};
  const toolResult = activity
    ? { ...structuredContent, activity }
    : structuredContent;

  return {
    content: [
      {
        type: "text" as const,
        text:
          serializedText ??
          (activity
            ? `${activity.summary}\n\nStructured result:\n${JSON.stringify(toolResult)}`
            : JSON.stringify(toolResult)),
      },
    ],
    structuredContent: toolResult,
    ...(privateMeta ? { _meta: privateMeta } : {}),
  };
}
