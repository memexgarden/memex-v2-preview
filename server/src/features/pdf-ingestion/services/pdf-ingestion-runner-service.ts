import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/save-insufficient-credits-error";
import type {
  PdfIngestionInitializeInput,
  PdfIngestionInitializeOutput,
  PdfIngestionRunnerServiceInterface,
} from "../types";

export class PdfIngestionRunnerService implements PdfIngestionRunnerServiceInterface {
  constructor(
    private readonly deps: {
      serviceUrl?: string;
      authToken?: string;
    },
  ) {}

  async initializePdfSource(
    input: PdfIngestionInitializeInput,
  ): Promise<PdfIngestionInitializeOutput> {
    const serviceUrl = this.deps.serviceUrl?.trim();
    if (!serviceUrl) {
      throw new Error("PDF ingestion worker URL is not configured");
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const authToken = this.deps.authToken?.trim();
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }

    const initializeUrl = `${serviceUrl.replace(/\/+$/g, "")}/pdf/initialize`;
    // Fresh signed uploads can briefly be unreadable by local Storage.
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const response = await fetch(initializeUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      });
      if (response.ok) {
        const result = (await response.json()) as {
          ok?: boolean;
          result?: PdfIngestionInitializeOutput;
          error?: string;
        };
        if (result.ok !== false && result.result) {
          return result.result;
        }

        throw new Error(
          result.error || "PDF ingestion worker returned no result",
        );
      }

      const body = await response.text().catch(() => "");
      if (response.status === 402) {
        throw new SaveInsufficientCreditsError();
      }
      const shouldRetry = response.status >= 500 && attempt < maxAttempts;
      if (!shouldRetry) {
        throw new Error(
          `Failed to initialize PDF ingestion (status ${response.status}): ${body}`,
        );
      }

      await new Promise((resolve) => setTimeout(resolve, attempt * 500));
    }

    throw new Error("PDF ingestion worker retry attempts were exhausted");
  }
}
