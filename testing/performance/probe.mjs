/* global window, document, ResizeObserver, MutationObserver, requestAnimationFrame */
// Installed before React loads, only inside the probe's disposable browser.
// Playwright serializes this function without module scope. React requires the exact hook name.
/* eslint-disable unicorn/consistent-function-scoping, no-underscore-dangle */
export function installProbe({ rows, rowKey }) {
  let stats;
  let measured;
  let previousFrame;
  let frame = 0;
  let commitFrame = -1;
  let renderer = 0;
  const seenRows = new Set();
  const observedElements = new WeakSet();
  const reset = () => {
    stats = {
      commits: 0,
      renderFrames: 0,
      mounts: 0,
      updates: 0,
      unmounts: 0,
      rowMeasurements: 0,
      rowRemounts: 0,
      frames: 0,
      longFrames: 0,
      worstFrameMs: 0,
    };
    measured = new Set();
    previousFrame = undefined;
    commitFrame = -1;
  };
  reset();
  const tick = (time) => {
    frame++;
    stats.frames++;
    if (previousFrame != null) {
      const delta = time - previousFrame;
      stats.worstFrameMs = Math.max(stats.worstFrameMs, delta);
      if (delta > 50) {
        stats.longFrames++;
      }
    }
    previousFrame = time;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  // Count performed work on composite fibers, excluding host DOM nodes
  // and subtrees React reused without rendering.
  const component = (fiber) => [0, 1, 11, 14, 15].includes(fiber.tag);
  function visit(fiber) {
    if (component(fiber) && fiber.flags & 1) {
      if (fiber.alternate) {
        stats.updates++;
      } else {
        stats.mounts++;
      }
    }
    if (fiber.child === fiber.alternate?.child) {
      return;
    }
    for (let child = fiber.child; child; child = child.sibling) {
      visit(child);
    }
  }
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    inject: () => ++renderer,
    onCommitFiberRoot(_, root) {
      stats.commits++;
      if (frame !== commitFrame) {
        stats.renderFrames++;
      }
      commitFrame = frame;
      visit(root.current);
    },
    onCommitFiberUnmount(_, fiber) {
      if (component(fiber)) {
        stats.unmounts++;
      }
    },
    onPostCommitFiberRoot() {},
  };
  const NativeObserver = ResizeObserver;
  window.ResizeObserver = class extends NativeObserver {
    constructor(callback) {
      super((entries, observer) => {
        for (const { target: element } of entries) {
          if (element.matches(rows)) {
            stats.rowMeasurements++;
            measured.add(element.getAttribute(rowKey));
          }
        }
        callback(entries, observer);
      });
    }
  };
  const afterPaint = () =>
    new Promise((resolve) =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => resolve(performance.now())),
      ),
    );
  // A row returning after virtualization is a remount. A second render
  // of the same DOM node is not.
  const mounts = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) {
          continue;
        }
        for (const element of node.matches(rows)
          ? [node]
          : node.querySelectorAll(rows)) {
          if (observedElements.has(element)) {
            continue;
          }
          observedElements.add(element);
          const key = element.getAttribute(rowKey);
          if (seenRows.has(key)) {
            stats.rowRemounts++;
          }
          seenRows.add(key);
        }
      }
    }
  });
  mounts.observe(document, { subtree: true, childList: true });
  window.performanceProbe = {
    reset,
    afterPaint,
    read() {
      if (document.hidden) {
        throw new Error("hidden-page");
      }
      return {
        ...stats,
        measuredRows: measured.size,
        mountedRows: document.querySelectorAll(rows).length,
      };
    },
  };
}
