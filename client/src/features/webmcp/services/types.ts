export type WebMcpToolResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent: unknown;
  isError?: boolean;
};

export type WebMcpToolDefinition = {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
  execute: (
    input: Record<string, unknown>,
  ) => Promise<WebMcpToolResult> | WebMcpToolResult;
};

export const toWebMcpToolResult = (value: unknown): WebMcpToolResult => ({
  content: [
    {
      type: "text",
      text: JSON.stringify(value) ?? "null",
    },
  ],
  structuredContent: value,
});

export interface WebMcpToolRegistrationServiceInterface {
  mount(tools: WebMcpToolDefinition[]): void;
  unmount(): void;
}
