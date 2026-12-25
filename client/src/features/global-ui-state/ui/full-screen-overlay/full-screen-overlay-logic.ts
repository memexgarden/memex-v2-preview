import { Logic } from "@app/common/features/core/logic/logic";

interface FullScreenOverlayLogicProps {
  shouldClose?: () => boolean;
  portalContainer?: "shadow-root" | "document-body";
  dismissible?: boolean;
  closing?: boolean;
  exitDurationMs?: number;
}

export interface FullScreenOverlayLogicState {
  internalCloseRequested: boolean;
  overlayZIndex?: number;
}

export interface FullScreenOverlayGlobalLogic {
  hideFullScreenOverlay: () => void;
  registerOverlay: (overlay: { id: string; close: () => void }) => void;
  unregisterOverlay: (id: string) => void;
  getOverlayZIndex?: (id: string) => number;
  shouldHandleEscape?: () => boolean;
}

interface FullScreenOverlayLogicDependencies extends FullScreenOverlayLogicProps {
  shadowRoot?: ShadowRoot;
  globalLogic: FullScreenOverlayGlobalLogic;
}

type OverlayServices = Pick<FullScreenOverlayLogicDependencies, "globalLogic">;
type OverlayInputs = Omit<
  FullScreenOverlayLogicDependencies,
  keyof OverlayServices
>;

export class FullScreenOverlayLogic extends Logic<
  OverlayServices & { initialInputs: OverlayInputs },
  FullScreenOverlayLogicState
> {
  private closeTimer: number | null = null;

  registerOverlay = (id: string, close: () => void): void =>
    this.deps.globalLogic.registerOverlay({ id, close });
  unregisterOverlay = (id: string): void =>
    this.deps.globalLogic.unregisterOverlay(id);
  getOverlayZIndex = (id: string): number =>
    this.deps.globalLogic.getOverlayZIndex!(id);
  shouldHandleEscape = (): boolean =>
    this.deps.globalLogic.shouldHandleEscape?.() !== false;

  constructor(deps: OverlayServices & { initialInputs: OverlayInputs }) {
    super({
      deps,
      initialState: {
        internalCloseRequested: false,
        overlayZIndex: undefined,
      },
    });
  }

  protected onInputsChange(previous: OverlayInputs): void {
    if (previous.closing && !this.currentInputs.closing) {
      this.clearCloseTimer();
      this.setState({ internalCloseRequested: false });
    }
  }

  protected async onCleanup(): Promise<void> {
    this.clearCloseTimer();
  }

  getPortalRoot(
    props = this.currentInputs,
  ): HTMLElement | ShadowRoot | undefined {
    if (props.portalContainer !== "shadow-root") {
      return undefined;
    }

    return props.shadowRoot;
  }

  getIsClosing(): boolean {
    return (
      this.state.internalCloseRequested || this.currentInputs.closing === true
    );
  }

  handleClose = () => {
    if (this.currentInputs.dismissible === false || this.getIsClosing()) {
      return;
    }

    if (this.currentInputs.shouldClose?.() === false) {
      return;
    }

    this.setState({ internalCloseRequested: true });
    this.clearCloseTimer();
    this.closeTimer = window.setTimeout(
      this.finishClose,
      this.currentInputs.exitDurationMs ?? 180,
    );
  };

  private finishClose = (): void => {
    this.closeTimer = null;
    this.deps.globalLogic.hideFullScreenOverlay();
    if (this.signal.aborted) return;
    this.closeTimer = window.setTimeout(() => {
      this.closeTimer = null;
      this.setState({ internalCloseRequested: false });
    }, 0);
  };

  private clearCloseTimer(): void {
    if (this.closeTimer == null) {
      return;
    }

    window.clearTimeout(this.closeTimer);
    this.closeTimer = null;
  }
}
