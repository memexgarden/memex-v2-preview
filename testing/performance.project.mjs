// The dashboard rendering benchmark on the template runner in
// testing/performance/. docs/agents/ci.md describes the fields.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";

const rows = '[data-grid-pagination-item="result"]';
const frame = '[role="article"]';
// The files that build the demo library: preview-pages.ts and the files it
// loads data from. A change to one is a new dataset. Rendering files, such as
// card-preview.ts, stay out, so their changes are compared with the baseline.
const demo = "client/src/features/landing-page/utils";
const demoData = [
  "demo-content.ts",
  "preview-assets.ts",
  "preview-pages-opening.ts",
  "preview-pages-research.ts",
  "preview-pages-social.ts",
  "preview-pages.ts",
  "tiktok-transcript.json",
];

function demoHash() {
  const hash = createHash("sha256");
  for (const file of demoData) {
    hash.update(file).update(readFileSync(join(demo, file)));
  }
  return hash.digest("hex");
}

// Playwright serializes this function without module scope.
function installDashboardLayout(row) {
  const all = () => [...globalThis.document.querySelectorAll(row)];
  globalThis.dashboardLayout = {
    scroller() {
      let parent = all()[0]?.parentElement;
      while (
        parent &&
        !(
          parent.scrollHeight > parent.clientHeight &&
          ["auto", "scroll"].includes(
            globalThis.getComputedStyle(parent).overflowY,
          )
        )
      ) {
        parent = parent.parentElement;
      }
      if (!parent) throw new Error("missing-scroll-container");
      return parent;
    },
    layout(index) {
      const ends = new Map();
      const boxes = all().map((element) => {
        const box = element.getBoundingClientRect();
        const lane = element.dataset.columnIndex;
        const last = ends.get(lane);
        if (last != null && box.top < last - 1)
          throw new Error("overlapping-results");
        ends.set(lane, box.bottom);
        return {
          index: Number(element.dataset.index),
          lane,
          top: box.top,
          height: box.height,
        };
      });
      const card = boxes.find((box) => box.index === index);
      if (!card || card.height <= 0) throw new Error("missing-target-card");
      const following = boxes.filter(
        (box) => box.lane === card.lane && box.index > index,
      );
      if (!following.length) throw new Error("missing-following-results");
      return {
        height: card.height,
        offsets: Object.fromEntries(
          following.map((box) => [box.index, box.top - card.top - card.height]),
        ),
      };
    },
  };
}

// The cards change state on each image load, and the browser decodes images in
// another order and at another speed each time. This function delivers one load
// or error event at a time, in a frame after one without a commit. So the state
// changes do not merge with each other or with other work.
function installImagePacing() {
  const held = [];
  const hold = (event) => {
    // The browser clears `event.target` after the dispatch.
    const [target] = event.composedPath();
    if (!event.isTrusted || target.tagName !== "IMG") return;
    event.stopImmediatePropagation();
    held.push({ target, type: event.type });
  };
  const types = ["load", "error"];
  for (const type of types) globalThis.addEventListener(type, hold, true);
  // Events of an image outside the document do not reach the window.
  const NativeImage = globalThis.Image;
  globalThis.Image = class extends NativeImage {
    constructor(...size) {
      super(...size);
      for (const type of types) this.addEventListener(type, hold, true);
    }
  };
  // An avatar skips the load event when `complete` is already true, and that
  // depends on the image cache of the browser.
  const delivered = new WeakSet();
  const image = globalThis.HTMLImageElement.prototype;
  const { get } = Object.getOwnPropertyDescriptor(image, "complete");
  Object.defineProperty(image, "complete", {
    configurable: true,
    get() {
      return get.call(this) && (delivered.has(this) || !this.src);
    },
  });
  let last;
  const deliver = () => {
    const { commits } = globalThis.performanceProbe.read();
    if (commits === last && !globalThis.reactIsRendering()) {
      const next = held.shift();
      if (next) {
        delivered.add(next.target);
        next.target.dispatchEvent(new Event(next.type));
      }
    }
    last = commits;
    globalThis.requestAnimationFrame(deliver);
  };
  globalThis.requestAnimationFrame(deliver);
}

// The next page of results renders at a low priority. That render makes no
// commit until it ends, which can take longer than the quiet time below.
// `pendingLanes` is the work that React still has to do for a root.
function installRenderCheck() {
  const roots = new Set();
  const hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  const { onCommitFiberRoot } = hook;
  hook.onCommitFiberRoot = (id, root, ...rest) => {
    roots.add(root);
    onCommitFiberRoot(id, root, ...rest);
  };
  globalThis.reactIsRendering = () =>
    [...roots].some((root) => root.pendingLanes !== 0);
}

// A step has settled when no request is open, React has no work left and the
// page made no commit and measured no row for 250 ms and 10 frames. The frames
// keep the wait valid on a slow machine. The virtual list ends a scroll 150 ms
// after the last scroll event, and that commit belongs to the step.
function trackSettled(page) {
  const open = new Set();
  let requests = 0;
  page.on("request", (request) => {
    requests++;
    open.add(request);
  });
  for (const event of ["requestfinished", "requestfailed"]) {
    page.on(event, (request) => open.delete(request));
  }
  return async () => {
    const deadline = Date.now() + 60000;
    for (;;) {
      const before = requests;
      await page.evaluate(async (end) => {
        await globalThis.document.fonts.ready;
        const frame = () =>
          new Promise((resolve) => globalThis.requestAnimationFrame(resolve));
        const work = () => {
          const { commits, rowMeasurements } =
            globalThis.performanceProbe.read();
          return globalThis.reactIsRendering()
            ? null
            : commits + "/" + rowMeasurements;
        };
        let last = work();
        let since = globalThis.performance.now();
        for (let frames = 0; ;) {
          await frame();
          if (Date.now() > end) throw new Error("page-did-not-settle");
          const current = work();
          if (current == null || current !== last) {
            last = current;
            since = globalThis.performance.now();
            frames = 0;
          } else if (
            ++frames >= 10 &&
            globalThis.performance.now() - since >= 250
          ) {
            return;
          }
        }
      }, deadline);
      if (!open.size && requests === before) return;
    }
  };
}

function checkColumn(before, after, expanded) {
  if (
    expanded
      ? after.height <= before.height
      : Math.abs(after.height - before.height) > 1
  )
    throw new Error("incorrect-card-height");
  let compared = 0;
  for (const [index, offset] of Object.entries(before.offsets)) {
    const current = after.offsets[index];
    if (current == null) continue;
    if (Math.abs(current - offset) > 2) throw new Error("stale-column-spacing");
    compared++;
  }
  if (!compared) throw new Error("no-comparable-following-results");
}

// The offline web bundle with the captured demo library. No account,
// backend or external API takes part.
async function start() {
  const cache = resolve(".cache/render-benchmark");
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, "site-"));
  const site = join(dir, "site");
  try {
    execFileSync(
      process.execPath,
      ["testing/search-evals/speed/dashboard-render/bundle.mjs"],
      {
        stdio: "inherit",
        env: { ...process.env, MEMEX_WEB_OUT_DIR: site },
      },
    );
    const { preview } = await import("vite");
    const server = await preview({
      configFile: false,
      root: dirname(site),
      publicDir: false,
      build: { outDir: site },
      preview: { host: "127.0.0.1", port: 4173, strictPort: false },
    });
    return {
      origin: server.resolvedUrls.local[0].replace(/\/$/, ""),
      async stop() {
        try {
          await server.close();
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

async function journey({ page, origin, phase }) {
  await page.addInitScript(installDashboardLayout, rows);
  await page.addInitScript(installRenderCheck);
  await page.addInitScript(installImagePacing);
  const settled = trackSettled(page);
  await phase("open", async () => {
    await page.goto(origin + "/dashboard?demo=hero-preview", {
      waitUntil: "domcontentloaded",
    });
    await page
      .locator(rows + " " + frame)
      .first()
      .waitFor();
    // The save prompt of the dashboard renders again 3 seconds after it mounts,
    // which is before the first row. That commit belongs to this phase.
    await page.waitForTimeout(3000);
    await settled();
  });
  const target = page
    .locator(rows + ":not([data-measure-result-height])")
    .filter({
      has: page.getByLabel("Expand result card", { exact: true }),
    })
    .first();
  await target.waitFor();
  const index = Number(await target.getAttribute("data-index"));
  const card = page.locator(rows + '[data-index="' + index + '"]');
  const layout = () =>
    page.evaluate((i) => globalThis.dashboardLayout.layout(i), index);
  const toggle = async (expand) => {
    const control = card
      .getByLabel(expand ? "Expand result card" : "Collapse result card", {
        exact: true,
      })
      .first();
    await control.scrollIntoViewIfNeeded();
    await settled();
    await phase(expand ? "expand" : "collapse", async () => {
      await control.evaluate(async (button, open) => {
        const article = button.closest('[role="article"]');
        button.click();
        for (let i = 0; i < 120; i++) {
          await new Promise((resolve) =>
            globalThis.requestAnimationFrame(resolve),
          );
          if ((article.dataset.resultCardExpanded === "true") === open) {
            return;
          }
        }
        throw new Error("card-toggle-timeout");
      }, expand);
      await settled();
    });
    return layout();
  };
  const before = await layout();
  checkColumn(before, await toggle(true), true);
  checkColumn(before, await toggle(false), false);
  // Leave the card open as it scrolls out of the virtual list.
  await card
    .getByLabel("Expand result card", { exact: true })
    .first()
    .evaluate((button) => button.click());
  await card.locator('[data-result-card-expanded="true"]').first().waitFor();
  await settled();
  await phase("scroll", async () => {
    // Each step settles, so the list loads its next page at the same step on
    // each machine. More steps make a frame trace that a slow machine cannot
    // send in the 10 seconds that the runner allows.
    for (let step = 0; step < 15; step++) {
      await page.evaluate(() => {
        const list = globalThis.dashboardLayout.scroller();
        list.scrollTop += (list.clientHeight * 2) / 3;
      });
      await settled();
    }
    await card.waitFor({ state: "detached" });
  });
  await phase("return", async () => {
    await page.evaluate(() => {
      globalThis.dashboardLayout.scroller().scrollTop = 0;
    });
    await card.waitFor();
    await settled();
  });
  checkColumn(before, await layout(), false);
  return { target: index };
}

export default {
  // The dataset follows the captured demo library. Change `journeyVersion`
  // when the journey changes. Either change needs `pnpm run benchmark:update`.
  dataset: "hero-preview-" + demoHash(),
  journeyVersion: "result-card-toggle-v2",
  // Hosted runs are notes for each ready pull request. docs/agents/testing.md
  // gives the reason.
  automatic: { local: true, hosted: true },
  threshold: 0.2,
  metrics: [
    "commits",
    "mounts",
    "updates",
    "unmounts",
    "rowMeasurements",
    "measuredRows",
    "rowRemounts",
    "layouts",
    "styleRecalculations",
  ],
  paths: {
    include: [
      "client/",
      "common/",
      "package.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "patches/",
      "testing/search-evals/speed/dashboard-render/bundle.mjs",
    ],
    exclude: [
      "*.md",
      "*.mdx",
      "*.test.ts",
      "*.test.tsx",
      "*.spec.ts",
      "*.spec.tsx",
      "client/touchpoints/mobile/",
    ],
  },
  probe: { rows, rowKey: "data-index" },
  chromium: async () => (await import("playwright")).chromium,
  start,
  journey,
};
