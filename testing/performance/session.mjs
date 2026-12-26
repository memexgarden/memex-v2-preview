/* global window */
import { once } from "node:events";
import { installProbe } from "./probe.mjs";

export const phases = ["open", "expand", "collapse", "scroll", "return"];

// One fresh browser context runs the project's journey once at one width.
export async function session({ browser, origin, width, project }) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    serviceWorkers: "block",
  });
  try {
    // External assets and APIs would make runs depend on the network.
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (
        url.origin !== new URL(origin).origin ||
        (route.request().method() !== "GET" &&
          !url.pathname.startsWith("/api/"))
      ) {
        return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    // How long a step may take, not a measurement. Slow computers need more than
    // 12 seconds.
    page.setDefaultTimeout(90000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.name));

    await page.addInitScript(installProbe, project.probe);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    const events = [];
    const windows = {};
    cdp.on("Tracing.dataCollected", ({ value }) => {
      for (const { name, ts } of value) {
        if (name === "DrawFrame" || name === "Paint") {
          events.push({ name, ts });
        }
      }
    });
    await cdp.send("Tracing.start", {
      categories:
        "devtools.timeline,disabled-by-default-devtools.timeline.frame",
      transferMode: "ReportEvents",
    });
    const counters = async () =>
      Object.fromEntries(
        (await cdp.send("Performance.getMetrics")).metrics.map((m) => [
          m.name,
          m.value,
        ]),
      );
    const samples = {};
    const afterPaint = () =>
      page.evaluate(() => window.performanceProbe.afterPaint());
    // The journey wraps each phase's interaction. `timings` that the
    // interaction returns are diagnostics, never compared.
    const phase = async (name, interact) => {
      if (!phases.includes(name) || samples[name]) {
        throw new Error("unexpected-phase " + name);
      }
      const base = await counters();
      await page.evaluate(() => window.performanceProbe?.reset());
      const result = await interact();
      // Fixed observation tail includes follow-up commits and effects.
      await page.waitForTimeout(250);
      const stats = await page.evaluate(() => window.performanceProbe.read());
      const end = await counters();
      windows[name] = [base.Timestamp * 1e6, end.Timestamp * 1e6];
      samples[name] = {
        ...result?.timings,
        ...stats,
        layouts: end.LayoutCount - base.LayoutCount,
        styleRecalculations: end.RecalcStyleCount - base.RecalcStyleCount,
      };
      return result;
    };
    const { target } = await project.journey({
      page,
      origin,
      width,
      phase,
      afterPaint,
    });
    if (errors.length) {
      throw new Error("benchmark-page-error-" + errors[0]);
    }
    const missing = phases.filter((name) => !samples[name]);
    if (missing.length) {
      throw new Error("missing-phase " + missing.join(","));
    }
    const complete = once(cdp, "Tracing.tracingComplete", {
      signal: AbortSignal.timeout(10000),
    });
    await cdp.send("Tracing.end");
    const [trace] = await complete;
    if (trace.dataLossOccurred) {
      throw new Error("incomplete-frame-trace");
    }
    for (const [name, [start, end]] of Object.entries(windows)) {
      const during = events.filter(
        (event) => event.ts >= start && event.ts <= end,
      );
      samples[name].drawnFrames = during.filter(
        (event) => event.name === "DrawFrame",
      ).length;
      samples[name].paints = during.filter(
        (event) => event.name === "Paint",
      ).length;
    }
    return { target, samples };
  } finally {
    await context.close();
  }
}
