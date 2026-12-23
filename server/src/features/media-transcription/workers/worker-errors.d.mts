export class GroqUpstreamError extends Error {
  constructor(
    status: number,
    body: string,
    requestId?: string | null,
    region?: string | null,
    cfRay?: string | null,
    retryAfterMs?: number | null,
  );
}
