import type { PageHelperBrowserServiceInterface } from "../ui/page-helper/types";

export class PageHelperBrowserService implements PageHelperBrowserServiceInterface {
  constructor(private readonly deps: { pageWindow: Window }) {}

  async notifyWhenCustomElementDefined({
    tagName,
    eventName,
  }: Parameters<
    PageHelperBrowserServiceInterface["notifyWhenCustomElementDefined"]
  >[0]): Promise<void> {
    void this.deps.pageWindow.customElements.whenDefined(tagName).then(() => {
      this.deps.pageWindow.requestAnimationFrame(() => {
        this.deps.pageWindow.document.dispatchEvent(new Event(eventName));
      });
    });
  }

  // "Open" from a site button navigates the website view.
  async openTab({ url }: { url: string }): Promise<void> {
    this.deps.pageWindow.location.assign(url);
  }
}
