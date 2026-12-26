import { Effect } from "effect";
import { toastManager } from "@/features/core/ui/coss/toast";
import { Logic } from "@app/common/features/core/logic/logic";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { isMemexTutorialPage } from "@/features/core/utils/memex-url-utils";

import { attachUiStylesToShadowRoot } from "@/features/ui-theme/utils/shadow-root-styles";
import {
  findButtonContainer,
  findClosestElementInComposedTree,
  findInfoRow,
  findRedditRows,
  isButtonContainer,
  isInfoRow,
  isRowOrPost,
  isSameRedditPost,
  REDDIT_BUTTON_CONTAINER_CLASS,
  REDDIT_ROW_AND_POST_ATTRIBUTES,
  resolvePostPermalink,
} from "../utils/reddit-page-elements";

const REDDIT_POST_HYDRATION_EVENT = "memex:reddit-posts-hydrated";
/**
 * No event reports a shadow root that an element attaches after it joined the
 * page. Reddit's posts do this when their component loads, which the hydration
 * event covers. For all other elements the whole page is searched again, at
 * most once in this time and only after the page changed.
 */
const FULL_SCAN_INTERVAL_MS = 3_000;
/**
 * A hidden tab gets no animation frame, so changes wait until it is visible.
 * Above this number one full scan replaces them, so they cannot keep an
 * unlimited number of removed elements in memory.
 */
const MAX_WAITING_ELEMENTS = 5_000;

interface RedditPostButton {
  id: string;
  permalink: string;
  container: HTMLElement;
}

export interface RedditInjectionLogicState {
  connectState: TaskState;
  connectError: string | null;
  posts: RedditPostButton[];
}

interface RedditInjectionLogicDependencies extends ExtUIContextType {}

export type RedditInjectionLogicDeps = Pick<
  RedditInjectionLogicDependencies,
  "services" | "globalLogic" | "bgModules" | "storage"
>;
export type RedditInjectionLogicProps = Omit<
  RedditInjectionLogicDependencies,
  keyof RedditInjectionLogicDeps | "globalState"
>;

export class RedditInjectionLogic extends Logic<
  RedditInjectionLogicDeps & { initialInputs: RedditInjectionLogicProps },
  RedditInjectionLogicState
> {
  private observer: MutationObserver | null = null;
  private observedRoots = new WeakSet<Node>();
  private scanAnimationFrame: number | null = null;
  private fullScanTimer: number | null = null;
  private isFullScanDue = true;
  private changedElements = new Set<Element>();
  private scannedPath: string | null = null;
  private rowOfContainer = new WeakMap<Element, Element>();
  private containerOfPost = new WeakMap<Element, HTMLElement>();

  constructor(
    deps: RedditInjectionLogicDeps & {
      initialInputs: RedditInjectionLogicProps;
    },
  ) {
    super({
      deps,
      initialState: {
        connectState: "pristine",
        connectError: null,
        posts: [],
      },
    });
  }

  async connectInjection() {
    if (!this.isRedditPage()) {
      return;
    }
    await this.executeTask("connect", () => this.connectEffect());
  }

  private connectEffect(): Effect.Effect<void, unknown> {
    const { bgModules } = this.deps;
    const signal = this.signal;
    return Effect.gen({ self: this }, function* () {
      yield* Effect.try({
        try: () => this.setupMutationObserver(),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      const { hostname } = window.location;
      if (hostname === "reddit.com" || hostname.endsWith(".reddit.com")) {
        yield* Effect.tryPromise({
          try: () =>
            bgModules.webExtension.notifyWhenCustomElementDefined({
              tagName: "shreddit-post",
              eventName: REDDIT_POST_HYDRATION_EVENT,
            }),
          catch: (error) => error,
        });
      }
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "reddit:connect-injection",
              errorClass: "yellow",
            },
          });
          toastManager.add({
            type: "error",
            title: "Could not connect Memex to Reddit",
          });
        }),
      ),
    );
  }

  private isRedditPage() {
    return (
      window.location.hostname.includes("reddit.com") ||
      window.location.hostname.includes("memex.garden") ||
      window.location.hostname.includes("localhost") ||
      isMemexTutorialPage(window.location.href)
    );
  }

  private setupMutationObserver() {
    this.observer = new MutationObserver((mutations) => {
      let hasNewContent = false;
      let hasRemovals = false;
      for (const mutation of mutations) {
        if (mutation.type === "attributes") {
          const element = mutation.target as Element;
          if (!isRowOrPost(element)) continue;
          this.addChangedElement(element);
          hasNewContent = true;
          continue;
        }
        if (mutation.removedNodes.length > 0) hasRemovals = true;
        for (const node of mutation.addedNodes) {
          if (!(node instanceof Element) || isButtonContainer(node)) continue;
          this.addChangedElement(node);
          hasNewContent = true;
        }
      }
      if (hasNewContent || hasRemovals) this.scheduleScan();
      if (hasNewContent) this.scheduleLaterFullScan();
    });

    this.observeNode(document.body);
    document.addEventListener(
      REDDIT_POST_HYDRATION_EVENT,
      this.scheduleFullScan,
    );
    this.scheduleFullScan();
  }

  private addChangedElement(element: Element) {
    if (this.isFullScanDue) return;
    this.changedElements.add(element);
    if (this.changedElements.size > MAX_WAITING_ELEMENTS) {
      this.isFullScanDue = true;
      this.changedElements.clear();
    }
  }

  private scheduleFullScan = () => {
    this.isFullScanDue = true;
    this.changedElements.clear();
    this.scheduleScan();
  };

  private scheduleLaterFullScan() {
    if (this.fullScanTimer != null) return;
    this.fullScanTimer = window.setTimeout(() => {
      this.fullScanTimer = null;
      this.scheduleFullScan();
    }, FULL_SCAN_INTERVAL_MS);
  }

  private scheduleScan() {
    if (this.scanAnimationFrame != null) return;
    this.scanAnimationFrame = window.requestAnimationFrame(() => {
      this.scanAnimationFrame = null;
      if (this.observer) this.scanChanges();
    });
  }

  private observeNode(node: Node) {
    if (this.observedRoots.has(node) || !this.observer) {
      return;
    }
    this.observer.observe(node, {
      childList: true,
      subtree: true,
      attributeFilter: REDDIT_ROW_AND_POST_ATTRIBUTES,
    });
    this.observedRoots.add(node);
  }

  private scanChanges() {
    const buttons = new Map<Element, RedditPostButton>();
    let isChanged = false;
    for (const post of this.state.posts) {
      if (post.container.isConnected) {
        buttons.set(post.container, post);
        continue;
      }
      // Reddit removes posts far from the view and puts the same elements back
      // later. A container left in them would block the new button.
      post.container.remove();
      isChanged = true;
      const row = this.rowOfContainer.get(post.container);
      if (row) this.addChangedElement(row);
    }

    // A row without a post takes its address from the page, so a navigation
    // inside the page can change every row.
    const { pathname } = window.location;
    const isFullScan = this.isFullScanDue || pathname !== this.scannedPath;
    const changedElements = isFullScan
      ? [document.body]
      : [...this.changedElements].filter((element) => element.isConnected);
    this.scannedPath = pathname;
    this.isFullScanDue = false;
    this.changedElements.clear();

    const rows = findRedditRows(changedElements, (root) =>
      this.observeNode(root),
    );
    for (const row of rows) {
      if (this.placeButton(row, buttons)) isChanged = true;
    }
    if (isChanged) this.setState({ posts: [...buttons.values()] });
  }

  private placeButton(
    row: Element,
    buttons: Map<Element, RedditPostButton>,
  ): boolean {
    if (findClosestElementInComposedTree(row, "shreddit-comment")) return false;
    const postEl = findClosestElementInComposedTree(row, "shreddit-post");
    const permalink = resolvePostPermalink(postEl);
    if (!permalink) return false;

    const rowContainer = findButtonContainer(row);
    if (rowContainer) {
      const button = buttons.get(rowContainer);
      if (!button || isSameRedditPost(button.permalink, permalink))
        return false;
      // Reddit reused this element for another post.
      rowContainer.remove();
      buttons.delete(rowContainer);
    } else if (postEl) {
      const hasButton =
        findButtonContainer(postEl) != null ||
        this.containerOfPost.get(postEl)?.isConnected;
      if (hasButton || (!isInfoRow(row) && findInfoRow(postEl))) return false;
    }

    const container = document.createElement("div");
    container.className = REDDIT_BUTTON_CONTAINER_CLASS;
    container.style.zIndex = "1";
    attachUiStylesToShadowRoot(container.attachShadow({ mode: "open" }));
    row.prepend(container);
    this.rowOfContainer.set(container, row);
    if (postEl) this.containerOfPost.set(postEl, container);
    buttons.set(container, { id: generateUUID(), permalink, container });
    return true;
  }

  disconnectInjection = () => {
    this.disposeInjection();
    this.setState({ posts: [] });
  };

  private disposeInjection(): void {
    document.removeEventListener(
      REDDIT_POST_HYDRATION_EVENT,
      this.scheduleFullScan,
    );
    this.observer?.disconnect();
    this.observer = null;
    this.observedRoots = new WeakSet<Node>();
    if (this.scanAnimationFrame != null) {
      window.cancelAnimationFrame(this.scanAnimationFrame);
      this.scanAnimationFrame = null;
    }
    if (this.fullScanTimer != null) {
      window.clearTimeout(this.fullScanTimer);
      this.fullScanTimer = null;
    }
    this.changedElements.clear();
    for (const post of this.state.posts) post.container.remove();
  }

  protected async onInitialize(): Promise<void> {
    void this.connectInjection();
  }

  protected async onCleanup(): Promise<void> {
    this.disposeInjection();
  }
}
