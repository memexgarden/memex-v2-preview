/** Loaded late, so that a restore also starts while the packages are missing. */
const loadAdapter = () =>
  Promise.all([import("effect"), import("./railway-adapter.mjs")]);

export async function applyRailwayRelease(params) {
  const [{ Effect }, adapter] = await loadAdapter();
  return await Effect.runPromise(adapter.applyRailwayRelease(params));
}

export async function applyRailwayPerformance(params) {
  const [{ Effect }, adapter] = await loadAdapter();
  return await Effect.runPromise(adapter.applyRailwayPerformance(params));
}
