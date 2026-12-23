export const IDLE_SLEEP_SERVICES = ["core", "workers", "provider-runtime"];

export const NATIVE_SOCKET_SLEEP_SERVICES = new Set([
  "workers",
  "provider-runtime",
]);
export const PROXIED_SOCKET_SLEEP_SERVICES = new Set([
  "qdrant",
  "realtime",
  "rest",
  "object-storage",
]);
export const ALL_SOCKET_SLEEP_SERVICES = new Set([
  ...NATIVE_SOCKET_SLEEP_SERVICES,
  ...PROXIED_SOCKET_SLEEP_SERVICES,
]);

const PROXIED_BACKEND_PORT_SPECS = {
  qdrant: {
    envKey: "MEMEX_QDRANT_BACKEND_PORT",
    base: 16333,
    servicePortEnv: "QDRANT_PORT",
  },
  realtime: {
    envKey: "MEMEX_REALTIME_BACKEND_PORT",
    base: 14000,
    servicePortEnv: "REALTIME_INTERNAL_PORT",
  },
  rest: {
    envKey: "MEMEX_REST_BACKEND_PORT",
    base: 13000,
    servicePortEnv: "PGRST_SERVER_PORT",
  },
  "object-storage": {
    envKey: "MEMEX_OBJECT_STORAGE_BACKEND_PORT",
    base: 17070,
    servicePortEnv: "MEMEX_OBJECT_STORAGE_PORT",
  },
};

function parseIdleSleepMinutesValue(raw) {
  if (!raw || raw === "0") return 0;
  if (!/^\d+$/.test(raw)) return 0;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}

function parseIdleSleepMinutesFromEnv(env) {
  return parseIdleSleepMinutesValue(
    readTrimmedEnv(env, "MEMEX_IDLE_SLEEP_MINUTES"),
  );
}

function parseRealtimeIdleSleepMinutesFromEnv(env) {
  const raw = readTrimmedEnv(env, "MEMEX_REALTIME_IDLE_SLEEP_MINUTES");
  if (raw) {
    return parseIdleSleepMinutesValue(raw);
  }
  return parseIdleSleepMinutesFromEnv(env);
}

export function resolveIdleSleepMinutes(config) {
  if (config?.mode === "railway") return 0;
  return parseIdleSleepMinutesFromEnv(config?.env);
}

export function resolveServiceIdleSleepMinutes(serviceName, config) {
  if (config?.mode === "railway") return 0;
  if (!ALL_SOCKET_SLEEP_SERVICES.has(serviceName)) return 0;
  if (serviceName === "realtime") {
    return parseRealtimeIdleSleepMinutesFromEnv(config?.env);
  }
  return parseIdleSleepMinutesFromEnv(config?.env);
}

export function resolveSocketListenPort(serviceName, config) {
  if (serviceName === "qdrant") return config.ports.qdrant;
  if (serviceName === "realtime") return config.ports.realtimeInternal;
  if (serviceName === "rest") return config.ports.rest;
  if (serviceName === "object-storage") return config.ports.objectStorage;
  if (serviceName === "workers") return config.ports.workers;
  if (serviceName === "provider-runtime") return config.ports.providerRuntime;
  throw new Error(`No socket listen port defined for service "${serviceName}"`);
}

export function resolveProxiedBackendPort(serviceName, config, publicPort) {
  const spec = PROXIED_BACKEND_PORT_SPECS[serviceName];
  const rawOverride = config?.env?.[spec.envKey]?.trim();
  if (rawOverride) {
    const parsed = Number(rawOverride);
    if (
      !Number.isInteger(parsed) ||
      parsed < 1 ||
      parsed > 65535 ||
      parsed === publicPort
    ) {
      throw new Error(
        `Invalid ${spec.envKey}: ${rawOverride} (must be 1..65535 and distinct from ${publicPort})`,
      );
    }
    return parsed;
  }
  const offsetPort = spec.base + (config?.portOffset ?? 0);
  return offsetPort === publicPort ? publicPort + 10000 : offsetPort;
}

export function readTrimmedEnv(env, key) {
  const value = env?.[key];
  if (typeof value !== "string") return "";
  return value.trim();
}
