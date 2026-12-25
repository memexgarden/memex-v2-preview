export const DEFAULT_LOCAL_POSTGRES_SHARED_BUFFERS_MB: number;
export const DEFAULT_REST_DB_POOL: number;
export const DEFAULT_REALTIME_DB_POOL: number;

export function smallWal(env?: Record<string, string | undefined>): boolean;

export function assertPostgresMaxConnections(options: {
  maxConnections: number;
  restPool: number;
  realtimeDbPool: number;
  realtimeReplicaPool: number;
}): void;

export function applyPostgresPerformanceArgs(
  baseArgs: readonly string[] | undefined,
  options: {
    env?: Record<string, string | undefined>;
    values: Record<string, unknown>;
    isRailway?: boolean;
    mode?: string;
  },
): string[];
