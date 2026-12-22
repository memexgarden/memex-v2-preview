import type katex from "katex";
import type { DynamicLatexServiceInterface, LatexRenderer } from "./types";

type KatexModule = typeof katex;

export class DynamicLatexService implements DynamicLatexServiceInterface {
  private katexModule: KatexModule | null = null;
  private loadPromise: Promise<void> | null = null;

  isReady(): boolean {
    return this.katexModule != null;
  }

  async preload(): Promise<void> {
    if (this.katexModule != null) {
      return;
    }

    this.loadPromise ??= import("katex")
      .then((module) => {
        this.katexModule = module.default;
      })
      .finally(() => {
        this.loadPromise = null;
      });

    await this.loadPromise;
  }

  renderLatexToString(
    latex: string,
    options: Parameters<LatexRenderer["renderLatexToString"]>[1],
  ): string | null {
    return this.katexModule?.renderToString(latex, options) ?? null;
  }
}
