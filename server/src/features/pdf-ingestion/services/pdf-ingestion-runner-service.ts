import { Effect, Schedule } from "effect";
import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/types";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  PdfIngestionWorkerFaultError,
  type PdfIngestionInitializeInput,
  type PdfIngestionInitializeOutput,
  type PdfIngestionRunnerServiceInterface,
} from "../types";

// The worker answers only after it opened the PDF and stored its page jobs.
const DEFAULT_TIMEOUT_MS = 300_000;
const MAX_RETRIES = 2;

type WorkerAnswer = { isAccepted: boolean; status: number; body: string };

function readResult({
  isAccepted,
  status,
  body,
}: WorkerAnswer): PdfIngestionInitializeOutput {
  if (status === 402) throw new SaveInsufficientCreditsError();
  if (!isAccepted) {
    const message = `Failed to initialize PDF ingestion (status ${status}): ${body}`;
    throw status >= 500
      ? new PdfIngestionWorkerFaultError(message)
      : new Error(message);
  }
  const { ok, result, error } = JSON.parse(body) as {
    ok?: boolean;
    result?: PdfIngestionInitializeOutput;
    error?: string;
  };
  if (ok === false || !result) {
    throw new Error(error || "PDF ingestion worker returned no result");
  }
  return result;
}

export class PdfIngestionRunnerService implements PdfIngestionRunnerServiceInterface {
  constructor(
    private readonly deps: {
      serviceUrl?: string;
      authToken?: string;
      timeoutMs?: number;
    },
  ) {}

  /** The save path takes a Promise. */
  initializePdfSource(
    input: PdfIngestionInitializeInput,
    options?: { signal?: AbortSignal },
  ): Promise<PdfIngestionInitializeOutput> {
    return runBoundaryEffect(this.requestInitialization(input), options);
  }

  private requestInitialization(
    input: PdfIngestionInitializeInput,
  ): Effect.Effect<PdfIngestionInitializeOutput, unknown> {
    const serviceUrl = this.deps.serviceUrl?.trim();
    if (!serviceUrl) {
      return Effect.fail(
        new Error("PDF ingestion worker URL is not configured"),
      );
    }
    const authToken = this.deps.authToken?.trim();
    return attempt(async (signal): Promise<WorkerAnswer> => {
      const response = await fetch(
        `${serviceUrl.replace(/\/+$/g, "")}/pdf/initialize`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify(input),
          signal,
        },
      );
      const { ok: isAccepted, status } = response;
      // The status says enough about a refusal whose text is lost.
      const body = await (isAccepted
        ? response.text()
        : response.text().catch(() => ""));
      return { isAccepted, status, body };
    }).pipe(
      Effect.flatMap((answer) => attemptSync(() => readResult(answer))),
      // Fresh signed uploads can briefly be unreadable by local Storage.
      Effect.retry({
        while: (error) => error instanceof PdfIngestionWorkerFaultError,
        times: MAX_RETRIES,
        schedule: Schedule.exponential("500 millis"),
      }),
      Effect.timeoutOrElse({
        duration: this.deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        orElse: () =>
          Effect.fail(new Error("PDF ingestion worker did not answer in time")),
      }),
    );
  }
}
