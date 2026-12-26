import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { getLiveTextSelectionRange } from "../highlighting-tooltip/tooltip-visibility";

type ReplayAction = (events: EventEmitter<ExtUIEvent>) => void;

interface PendingAction {
  replay: ReplayAction;
  selection: Range | null;
  page: string | null;
}

export interface ActionOptions {
  /** Runs with the text that is selected now. */
  keepsSelection?: boolean;
  /** Runs only while this page is open, as a save must not reach the next one. */
  onlyOnThisPage?: boolean;
}

/** The address without the parts that a page changes while somebody reads. */
function getPage(pageWindow: Window): string {
  return pageWindow.location.origin + pageWindow.location.pathname;
}

/** What the person did before the in-page UI could handle it, in order. */
export class StandbyActions {
  private pending: PendingAction[] = [];

  constructor(private readonly pageWindow: Window & typeof globalThis) {}

  add(replay: ReplayAction, options: ActionOptions = {}): void {
    const { pageWindow } = this;
    this.pending.push({
      replay,
      selection:
        (options.keepsSelection &&
          getLiveTextSelectionRange(pageWindow)?.cloneRange()) ||
        null,
      page: options.onlyOnThisPage ? getPage(pageWindow) : null,
    });
  }

  clear(): void {
    this.pending = [];
  }

  replay(events: EventEmitter<ExtUIEvent>): void {
    const actions = this.pending;
    this.pending = [];
    for (const { page, selection, replay } of actions) {
      if (page != null && page !== getPage(this.pageWindow)) continue;
      if (selection && !getLiveTextSelectionRange(this.pageWindow)) {
        this.pageWindow.getSelection()?.addRange(selection);
      }
      replay(events);
    }
  }
}
