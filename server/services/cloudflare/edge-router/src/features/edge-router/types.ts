export interface HealthMonitorHttpServiceInterface {
  probe(url: string): Promise<Response>;
  sendAlert(input: { url: string; body: string }): Promise<Response>;
}

export type WorkerContext = {
  waitUntil(promise: Promise<unknown>): void;
};

export const HEALTH_PROBE_TIMEOUT_MS = 5_000;
