import {
  loadPerformanceProfiles,
  validatePerformanceValues,
} from "../../../server/launcher/performance.mjs";

/** The launcher's own `eco` preset as environment variables. */
export async function ecoPerformanceEnv() {
  const profiles = await loadPerformanceProfiles();
  const values = Object.fromEntries(
    profiles.settings.map(({ id, values: presets }) => [id, presets.eco]),
  );
  return validatePerformanceValues(values, profiles).envVars;
}
