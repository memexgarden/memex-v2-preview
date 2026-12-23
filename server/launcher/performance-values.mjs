import {
  DEFAULT_REALTIME_DB_POOL,
  DEFAULT_REALTIME_REPLICA_POOL,
  DEFAULT_REST_DB_POOL,
  assertPostgresMaxConnections,
} from "./postgres-performance.mjs";
import { readTrimmedEnv } from "./socket-sleep.mjs";

function parseSettingValue(setting, rawValue, sourceLabel = setting.env) {
  if (setting.type === "boolean") {
    if (typeof rawValue === "boolean") return rawValue;
    if (typeof rawValue === "string") {
      const normalized = rawValue.trim().toLowerCase();
      if (["true", "1", "on"].includes(normalized)) return true;
      if (["false", "0", "off"].includes(normalized)) return false;
    }
    throw new Error(
      `Invalid boolean value for ${sourceLabel}: ${JSON.stringify(rawValue)}`,
    );
  }

  if (setting.type === "enum") {
    const allowed = (setting.options ?? []).map((option) => option.value);
    const normalized =
      typeof rawValue === "string" ? rawValue.trim() : String(rawValue);
    if (!allowed.includes(normalized)) {
      throw new Error(
        `Invalid value for ${sourceLabel}: ${JSON.stringify(rawValue)}. Expected one of: ${allowed.join(", ")}`,
      );
    }
    return normalized;
  }

  const numeric =
    typeof rawValue === "number"
      ? rawValue
      : typeof rawValue === "string" && rawValue.trim().length > 0
        ? Number(rawValue.trim())
        : Number.NaN;
  if (
    !Number.isInteger(numeric) ||
    (typeof setting.min === "number" && numeric < setting.min) ||
    (typeof setting.max === "number" && numeric > setting.max)
  ) {
    throw new Error(
      `Invalid integer value for ${sourceLabel}: ${JSON.stringify(rawValue)} (expected ${setting.min}..${setting.max})`,
    );
  }
  return numeric;
}

function serializeSettingEnvValue(setting, value) {
  if (setting.type === "boolean") return value ? "true" : "false";
  return String(value);
}

export function validatePerformanceValues(values, profiles) {
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    throw new Error("Performance settings values must be an object");
  }
  const byId = new Map(
    profiles.settings.map((setting) => [setting.id, setting]),
  );
  const settingValues = {};
  const envVars = {};

  for (const [id, rawValue] of Object.entries(values)) {
    const setting = byId.get(id);
    if (!setting) {
      throw new Error(`Unknown performance setting "${id}"`);
    }
    const parsed = parseSettingValue(setting, rawValue, id);
    settingValues[id] = parsed;
    envVars[setting.env] = serializeSettingEnvValue(setting, parsed);
  }

  if (settingValues["postgres.maxConnections"] !== undefined) {
    const restPool = settingValues["rest.dbPool"] ?? DEFAULT_REST_DB_POOL;
    const realtimeDbPool =
      settingValues["realtime.dbPoolSize"] ?? DEFAULT_REALTIME_DB_POOL;
    const realtimeReplicaPool =
      settingValues["realtime.dbPoolSize"] !== undefined
        ? Math.max(1, settingValues["realtime.dbPoolSize"])
        : DEFAULT_REALTIME_REPLICA_POOL;
    assertPostgresMaxConnections({
      maxConnections: settingValues["postgres.maxConnections"],
      restPool,
      realtimeDbPool,
      realtimeReplicaPool,
    });
  }

  return { settingValues, envVars };
}

export function readConfiguredSettings(env, profiles) {
  const parsed = {};
  for (const setting of profiles.settings) {
    const raw = readTrimmedEnv(env, setting.env);
    if (!raw) continue;
    parsed[setting.id] = parseSettingValue(setting, raw, setting.env);
  }
  return parsed;
}
