import type { BrowserLocationServiceInterface } from "./types";

export class BrowserLocationService implements BrowserLocationServiceInterface {
  constructor(private readonly deps: { window: Pick<Window, "location"> }) {}

  getCurrentUrl(): string {
    return this.deps.window.location.href;
  }
}
