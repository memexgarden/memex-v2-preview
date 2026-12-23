import { UIFrontendAppProvider } from "@/features/core/live/ui/frontend-app-runtime";
import { attachUiStylesToShadowRoot } from "@/features/ui-theme/utils/shadow-root-styles";
import { observeResize } from "@/features/core/logic/observe-resize";
import type { ComponentProps, ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { OverlayEnvironmentProvider } from "@/features/core/ui/components/overlay";
import { ObsidianResourceScope } from "./obsidian-resource-scope";
import { ObsidianSidebarSurface } from "./sidebar-surface";
import type { ObsidianRuntime } from "./runtime";
import type { MemexSidebarHostMessage } from "@/features/obsidian/utils/sidebar-iframe-bridge";

const OVERLAY_HOST_ATTRIBUTE = "data-memex-obsidian-sidebar-overlay";

type SurfaceCallbacks = Pick<
  ComponentProps<typeof ObsidianSidebarSurface>,
  "onHostBridgeReady" | "onHostBridgeClosed"
>;

export interface ObsidianSidebarSessionCacheOptions {
  runtime?: ObsidianRuntime;
  startLoginFlow?: () => Promise<void>;
  openExternalUrl?: (url: string) => Promise<void>;
  renderSurface?: (callbacks: SurfaceCallbacks) => ReactNode;
}

export class ObsidianSidebarSessionCache {
  private readonly sessionScope = new ObsidianResourceScope();
  private readonly attachmentScope = new ObsidianResourceScope();
  private overlayHost: HTMLDivElement | null = null;
  private surfaceRoot: HTMLDivElement | null = null;
  private shadowRoot: ShadowRoot | null = null;
  private root: Root | null = null;
  private activeContainer: HTMLElement | null = null;
  private sendHostMessage: ((message: MemexSidebarHostMessage) => void) | null =
    null;
  private pendingHostMessages: MemexSidebarHostMessage[] = [];

  constructor(private readonly options: ObsidianSidebarSessionCacheOptions) {}

  attach(containerEl: HTMLElement): void {
    this.ensureSession();
    const scope = this.attachmentScope.open();
    this.activeContainer = containerEl;
    const unobserveResize = observeResize(containerEl, () => {
      this.updateOverlayPosition();
    });
    this.attachmentScope.addCleanup(scope, unobserveResize);

    window.addEventListener("resize", this.handleViewportChange);
    window.addEventListener("scroll", this.handleViewportChange, true);
    this.attachmentScope.addCleanup(scope, () => {
      window.removeEventListener("resize", this.handleViewportChange);
      window.removeEventListener("scroll", this.handleViewportChange, true);
    });

    this.updateOverlayPosition();
    const rafId = window.requestAnimationFrame(() => {
      this.updateOverlayPosition();
    });
    this.attachmentScope.addCleanup(scope, () => {
      window.cancelAnimationFrame(rafId);
    });
  }

  park(containerEl?: HTMLElement): void {
    if (containerEl != null && this.activeContainer !== containerEl) {
      return;
    }

    this.activeContainer = null;
    this.attachmentScope.closeSync();

    if (this.overlayHost == null) {
      return;
    }

    this.overlayHost.style.visibility = "hidden";
    this.overlayHost.setAttribute("aria-hidden", "true");
    this.overlayHost.style.pointerEvents = "none";
    this.overlayHost.style.opacity = "0";
  }

  postMessage(message: MemexSidebarHostMessage): void {
    if (this.sendHostMessage != null) {
      this.sendHostMessage(message);
      return;
    }

    this.pendingHostMessages.push(message);
  }

  dispose(): void {
    this.park();
    this.sessionScope.closeSync();
  }

  private ensureSession(): void {
    if (this.overlayHost != null) {
      return;
    }

    const scope = this.sessionScope.open();
    const overlayHost = document.createElement("div");
    overlayHost.setAttribute(OVERLAY_HOST_ATTRIBUTE, "true");
    overlayHost.setAttribute("aria-hidden", "true");
    overlayHost.style.position = "fixed";
    overlayHost.style.inset = "0 auto auto 0";
    overlayHost.style.width = "0";
    overlayHost.style.height = "0";
    overlayHost.style.overflow = "hidden";
    overlayHost.style.pointerEvents = "none";
    overlayHost.style.opacity = "0";
    overlayHost.style.visibility = "hidden";

    const shadowRoot = overlayHost.attachShadow({ mode: "open" });
    attachUiStylesToShadowRoot(shadowRoot);
    const surfaceRoot = document.createElement("div");
    surfaceRoot.className = "memex-obsidian-sidebar-root";
    surfaceRoot.style.display = "flex";
    surfaceRoot.style.height = "100%";
    surfaceRoot.style.minHeight = "0";
    surfaceRoot.style.width = "100%";
    surfaceRoot.style.overflow = "hidden";
    shadowRoot.appendChild(surfaceRoot);

    document.body.appendChild(overlayHost);

    this.overlayHost = overlayHost;
    this.surfaceRoot = surfaceRoot;
    this.shadowRoot = shadowRoot;

    const root = createRoot(surfaceRoot);
    this.root = root;
    this.sessionScope.addCleanup(scope, () => {
      root.unmount();
      if (this.root === root) {
        this.root = null;
      }
      surfaceRoot.remove();
      if (this.surfaceRoot === surfaceRoot) {
        this.surfaceRoot = null;
      }
      overlayHost.remove();
      if (this.overlayHost === overlayHost) {
        this.overlayHost = null;
      }
      if (this.shadowRoot === shadowRoot) {
        this.shadowRoot = null;
      }
      this.sendHostMessage = null;
      this.pendingHostMessages = [];
    });

    root.render(
      <OverlayEnvironmentProvider anchor={surfaceRoot}>
        {this.renderSurface()}
      </OverlayEnvironmentProvider>,
    );
  }

  private renderSurface(): ReactNode {
    const callbacks: SurfaceCallbacks = {
      onHostBridgeReady: (sendMessage) => {
        this.sendHostMessage = sendMessage;
        const pendingMessages = [...this.pendingHostMessages];
        this.pendingHostMessages = [];
        for (const message of pendingMessages) {
          sendMessage(message);
        }
      },
      onHostBridgeClosed: () => {
        this.sendHostMessage = null;
      },
    };

    if (this.options.renderSurface != null) {
      return this.options.renderSurface(callbacks);
    }

    if (
      this.options.runtime == null ||
      this.options.startLoginFlow == null ||
      this.options.openExternalUrl == null
    ) {
      throw new Error(
        "Obsidian sidebar session cache requires a runtime and handlers for login and external URLs.",
      );
    }

    return (
      <UIFrontendAppProvider context={this.options.runtime.getContextValue()}>
        <ObsidianSidebarSurface
          runtime={this.options.runtime}
          startLoginFlow={this.options.startLoginFlow}
          openExternalUrl={this.options.openExternalUrl}
          {...callbacks}
        />
      </UIFrontendAppProvider>
    );
  }

  private handleViewportChange = (): void => {
    this.updateOverlayPosition();
  };

  private updateOverlayPosition(): void {
    const overlayHost = this.overlayHost;
    const activeContainer = this.activeContainer;
    if (overlayHost == null) {
      return;
    }

    if (activeContainer == null || !activeContainer.isConnected) {
      overlayHost.setAttribute("aria-hidden", "true");
      overlayHost.style.visibility = "hidden";
      overlayHost.style.pointerEvents = "none";
      overlayHost.style.opacity = "0";
      return;
    }

    const bounds = activeContainer.getBoundingClientRect();
    const width = Math.max(0, Math.round(bounds.width));
    const height = Math.max(0, Math.round(bounds.height));

    overlayHost.style.left = `${Math.round(bounds.left)}px`;
    overlayHost.style.top = `${Math.round(bounds.top)}px`;
    overlayHost.style.width = `${width}px`;
    overlayHost.style.height = `${height}px`;

    const isVisible = width > 0 && height > 0;
    overlayHost.setAttribute("aria-hidden", String(!isVisible));
    overlayHost.style.visibility = isVisible ? "visible" : "hidden";
    overlayHost.style.pointerEvents = isVisible ? "auto" : "none";
    overlayHost.style.opacity = isVisible ? "1" : "0";
  }
}
