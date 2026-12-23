import type { ShadowRootServiceInterface } from "./types";

export class ChromeShadowRootService implements ShadowRootServiceInterface {
  constructor(private readonly deps: { dom: typeof chrome.dom }) {}

  get openOrClosedShadowRoot() {
    const { dom } = this.deps;
    return dom.openOrClosedShadowRoot?.bind(dom);
  }
}
