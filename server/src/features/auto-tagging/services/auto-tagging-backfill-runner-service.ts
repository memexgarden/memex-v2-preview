import type {
  AutoTaggingBackfillRunnerServiceInterface,
  AutoTaggingBackfillRunnerTriggerInput,
} from "../types";

export class AutoTaggingBackfillRunnerService implements AutoTaggingBackfillRunnerServiceInterface {
  constructor(
    private readonly config: { serviceUrl?: string; authToken?: string },
  ) {}

  async trigger(
    input: AutoTaggingBackfillRunnerTriggerInput = {},
  ): Promise<void> {
    const serviceUrl = this.config.serviceUrl?.trim();
    if (!serviceUrl) {
      throw new Error("Auto-tagging backfill worker URL is not configured");
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const authToken = this.config.authToken?.trim();
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const response = await fetch(
      `${serviceUrl.replace(/\/+$/g, "")}/run/auto-tagging-backfill`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      },
    );
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(
        `Failed to trigger auto-tagging backfill worker (status ${response.status}): ${body}`,
      );
    }
  }
}
