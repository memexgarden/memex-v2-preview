import { repeats, widths } from "./run.mjs";
import { phases } from "./session.mjs";

// Work counts that repeat exactly on one machine. A registration compares a
// subset of them. Timings, paints and frames vary between runs and machines,
// so they stay diagnostics.
export const counts = [
  "commits",
  "mounts",
  "updates",
  "unmounts",
  "rowMeasurements",
  "measuredRows",
  "rowRemounts",
  "layouts",
  "styleRecalculations",
];
const diagnostics = [
  "renderFrames",
  "drawnFrames",
  "paints",
  "frames",
  "longFrames",
  "worstFrameMs",
  "mountedRows",
];
// Each of these is above zero in a valid sample.
const required = new Set(["frames", "mountedRows"]);
const requiredOnOpen = new Set([
  "drawnFrames",
  "paints",
  "commits",
  "mounts",
  "renderFrames",
]);

export function summarize(samples) {
  if (samples.length !== widths.length * phases.length * repeats) {
    throw new Error("incomplete-render-run");
  }
  const summary = {};
  for (const width of widths) {
    const rows = samples.filter((row) => row.width === width);
    const target = rows[0]?.target;
    if (target == null || rows.some((row) => row.target !== target)) {
      throw new Error("inconsistent-target " + width);
    }
    for (const phase of phases) {
      const group = rows.filter((row) => row.phase === phase);
      if (
        group.length !== repeats ||
        !Array.from({ length: repeats }, (_, i) => i + 1).every((i) =>
          group.some((row) => row.repeat === i),
        )
      ) {
        throw new Error("missing-or-duplicate-repeat");
      }
      const timings = Object.keys(group[0].metrics).filter(
        (metric) => !counts.includes(metric) && !diagnostics.includes(metric),
      );
      const keys = [...counts, ...diagnostics, ...timings];
      for (const row of group) {
        if (Object.keys(row.metrics).length !== keys.length) {
          throw new Error("inconsistent-metrics " + width + " " + phase);
        }
      }
      for (const metric of keys) {
        const values = group
          .map((row) => row.metrics[metric])
          .toSorted((a, b) => a - b);
        if (
          values.some((value) => !Number.isFinite(value) || value < 0) ||
          ((required.has(metric) ||
            timings.includes(metric) ||
            (phase === "open" && requiredOnOpen.has(metric))) &&
            values[0] === 0)
        ) {
          throw new Error(
            "invalid-render-metric " + width + " " + phase + " " + metric,
          );
        }
        summary[width + "/" + phase + "/" + metric] = {
          median: values[Math.floor(repeats / 2)],
          min: values[0],
          max: values.at(-1),
        };
      }
    }
  }
  return summary;
}

export const compared = (summary, project) =>
  Object.fromEntries(
    Object.entries(summary).filter(([key]) =>
      project.metrics.includes(key.split("/")[2]),
    ),
  );

export function compatibility(project, browser) {
  return {
    dataset: project.dataset,
    journeyVersion: project.journeyVersion,
    browser,
    widths,
    repeats,
    phases,
    metrics: project.metrics,
  };
}

// A baseline from another dataset, journey, browser or metric set cannot
// show a regression. The names of the differences say what to update.
export function incompatible(baseline, current) {
  return Object.keys(current).filter(
    (field) =>
      JSON.stringify(baseline.compatibility?.[field]) !==
      JSON.stringify(current[field]),
  );
}

export function regressions(summary, baseline, project) {
  const flags = [];
  for (const [key, { median }] of Object.entries(compared(summary, project))) {
    const prior = baseline.medians[key]?.median;
    if (!Number.isFinite(prior)) {
      throw new Error("invalid-render-baseline " + key);
    }
    if (median > prior * (1 + project.threshold)) {
      flags.push({
        key,
        prior,
        median,
        percent: prior === 0 ? null : Math.round((median / prior - 1) * 100),
      });
    }
  }
  return flags;
}
