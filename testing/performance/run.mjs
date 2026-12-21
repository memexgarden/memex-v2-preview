import { phases, session } from "./session.mjs";

export const widths = [1280, 390];
export const repeats = 5;

export async function measure(project, emit) {
  const app = await project.start();
  let browser;
  try {
    const chromium = await project.chromium();
    browser = await chromium.launch({ headless: true });
    for (let repeat = 1; repeat <= repeats; repeat++) {
      for (const width of widths) {
        const { target, samples } = await session({
          browser,
          origin: app.origin,
          width,
          project,
        });
        for (const phase of phases) {
          emit({ width, repeat, target, phase, metrics: samples[phase] });
        }
      }
    }
    return browser.version();
  } finally {
    try {
      await browser?.close();
    } finally {
      await app.stop();
    }
  }
}
