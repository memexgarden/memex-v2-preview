import { readFileSync, writeFileSync } from "node:fs";
import { parseEnvFile } from "../../../server/launcher/storage-environment.mjs";

export const overridesMarker =
  "# >>> e2e namespace overrides (backend-namespace.mjs)";

// Above the overrides block, so that it wins over the preset.
export function addIdleSleep(envFile) {
  const text = readFileSync(envFile, "utf8");
  const [base, ...rest] = text.split(overridesMarker);
  if (Object.hasOwn(parseEnvFile(base), "MEMEX_IDLE_SLEEP_MINUTES"))
    return false;
  const lines =
    "MEMEX_IDLE_SLEEP_MINUTES=1\nMEMEX_REALTIME_IDLE_SLEEP_MINUTES=1\n";
  writeFileSync(
    envFile,
    [base.replace(/\n*$/, "\n") + lines, ...rest].join(overridesMarker),
    { mode: 0o600 },
  );
  return true;
}
