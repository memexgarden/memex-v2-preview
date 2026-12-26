import { Effect, Result } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { FrontendLogicProps } from "@/features/core/logic/types";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";

export const LINKEDIN_TAG_PICKER_OVERLAY_Z_INDEX = 2147483647;

export interface LinkedInPostTagPickerRequest {
  postUrl: string;
  targetElement: HTMLElement;
  requestKey: number;
}

export interface LinkedInPostTagPickerBridgeLogicState {
  request: LinkedInPostTagPickerRequest | null;
  savingTagId: string | null;
}

type AppDeps = FrontendLogicProps<never, never, "background">;

type LinkedInPostTagPickerBridgeLogicDeps = Omit<
  AppDeps,
  "api" | "services"
> & {
  services: { logger: LoggerServiceInterface };
  api: {
    background: Pick<
      NonNullable<AppDeps["api"]["background"]>,
      "pageInteractions"
    >;
  };
};

interface LinkedInPostTagPickerBridgeLogicInputs {
  events: EventEmitter<ExtUIEvent>;
  now(): number;
  getUserId(): string | undefined;
  overlayHost: HTMLElement | null;
}

export class PostTagPickerBridgeLogic extends LogicWithRPC<
  LinkedInPostTagPickerBridgeLogicDeps & {
    initialInputs: LinkedInPostTagPickerBridgeLogicInputs;
  },
  LinkedInPostTagPickerBridgeLogicState,
  never,
  { events: EventEmitter<never> }
> {
  remoteInterface = { events: this.events };

  private disconnectEvents: (() => void) | null = null;

  private saveInFlight = false;
  private readonly pendingSaves = new WeakMap<
    HTMLElement,
    LinkedInPostTagPickerRequest
  >();
  private elevatedOverlayHost: HTMLElement | null = null;
  private previousOverlayHostZIndex = "";

  constructor(
    deps: LinkedInPostTagPickerBridgeLogicDeps & {
      initialInputs: LinkedInPostTagPickerBridgeLogicInputs;
    },
  ) {
    super({
      deps,
      initialState: { request: null, savingTagId: null },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.connect();
  }

  protected onInputsChange(
    previous: LinkedInPostTagPickerBridgeLogicInputs,
  ): void {
    if (
      previous.events !== this.currentInputs.events ||
      previous.overlayHost !== this.currentInputs.overlayHost
    ) {
      this.connect();
    }
  }

  private connect(): void {
    this.disconnect();
    this.disconnectEvents = this.listen(this.currentInputs.events, (event) => {
      if (event.type !== "linkedinPostTagPickerRequested") {
        return;
      }
      this.saveInFlight = false;
      this.setRequest({
        postUrl: event.postUrl,
        targetElement: event.targetElement,
        requestKey: this.currentInputs.now(),
      });
      this.setState({
        savingTagId: null,
      });
    });
    this.updateOverlayHostElevation();
  }

  private updateOverlayHostElevation(): void {
    this.restoreOverlayHost();
    if (this.state.request)
      this.elevateOverlayHost(this.currentInputs.overlayHost);
  }

  disconnect = (): void => {
    this.disconnectEvents?.();
    this.disconnectEvents = null;
    this.restoreOverlayHost();
  };

  protected async onCleanup(): Promise<void> {
    this.disconnect();
  }

  close = (): void => {
    this.saveInFlight = false;
    this.setRequest(null);
    this.setState({ savingTagId: null });
  };

  selectTag = async (tag: TagEntity): Promise<void> => {
    const request = this.state.request;
    if (!request || this.saveInFlight) {
      return;
    }

    this.saveInFlight = true;
    this.pendingSaves.set(request.targetElement, request);
    this.setState({ savingTagId: tag.id });
    setPillLabel(request.targetElement, "Saving...");
    await Effect.runPromise(this.saveTagEffect(request, tag));
  };

  private saveTagEffect(
    request: LinkedInPostTagPickerRequest,
    tag: TagEntity,
  ): Effect.Effect<void, unknown> {
    const { signal } = this;
    const { targetElement, postUrl } = request;
    const expectedUserId = this.currentInputs.getUserId();
    const canUpdatePill = () =>
      targetElement.isConnected &&
      targetElement.dataset.linkedinPostUrl === postUrl &&
      this.pendingSaves.get(targetElement) === request;
    return Effect.gen({ self: this }, function* () {
      const saved = yield* Effect.result(
        savePostTagEffect({
          postUrl,
          tag,
          expectedUserId,
          pageInteractions: this.deps.api.background.pageInteractions,
          logger: this.deps.services.logger,
          events: this.currentInputs.events,
        }),
      );
      const isSaved = Result.isSuccess(saved);
      if (canUpdatePill()) {
        if (isSaved) markLinkedInMenuItemAsSaved(targetElement, postUrl);
        setPillLabel(targetElement, isSaved ? "Tagged" : "Add tags");
      }
      if (signal.aborted || this.state.request !== request) return;
      if (isSaved) {
        this.close();
      } else {
        this.saveInFlight = false;
        this.setState({ savingTagId: null });
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (this.pendingSaves.get(targetElement) === request) {
            this.pendingSaves.delete(targetElement);
          }
        }),
      ),
    );
  }

  private setRequest(request: LinkedInPostTagPickerRequest | null): void {
    this.setState({ request });
    if (request) {
      this.elevateOverlayHost(this.currentInputs.overlayHost);
    } else {
      this.restoreOverlayHost();
    }
  }

  private elevateOverlayHost(host: HTMLElement | null): void {
    if (!host || this.elevatedOverlayHost === host) {
      return;
    }
    this.restoreOverlayHost();
    this.elevatedOverlayHost = host;
    this.previousOverlayHostZIndex = host.style.zIndex;
    host.style.zIndex = String(LINKEDIN_TAG_PICKER_OVERLAY_Z_INDEX);
  }

  private restoreOverlayHost(): void {
    if (!this.elevatedOverlayHost) {
      return;
    }
    this.elevatedOverlayHost.style.zIndex = this.previousOverlayHostZIndex;
    this.elevatedOverlayHost = null;
    this.previousOverlayHostZIndex = "";
  }
}

/** The save and the report of its failure finish also after the picker closes. */
function savePostTagEffect({
  postUrl,
  tag,
  expectedUserId,
  pageInteractions,
  logger,
  events,
}: {
  postUrl: string;
  tag: TagEntity;
  expectedUserId: string | undefined;
  pageInteractions: LinkedInPostTagPickerBridgeLogicDeps["api"]["background"]["pageInteractions"];
  logger: LoggerServiceInterface;
  events: EventEmitter<ExtUIEvent>;
}): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.tryPromise({
      try: () =>
        pageInteractions.saveContentEntity({
          data: { url: postUrl },
          tag_ids: [tag.id],
          responseMode: "receipt",
          expectedUserId,
        }),
      catch: (error) => error,
    }).pipe(
      Effect.asVoid,
      Effect.tapError((error) =>
        Effect.sync(() => {
          events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message:
              "Error saving LinkedIn post with tag: " +
              (error as Error).message,
          });
          logger.error("Memex: Failed to save LinkedIn post with tag", {
            error,
          });
        }),
      ),
    ),
  );
}

function setPillLabel(targetElement: HTMLElement, label: string): void {
  if (targetElement.isConnected) {
    targetElement.textContent = label;
  }
}

function markLinkedInMenuItemAsSaved(
  targetElement: HTMLElement,
  postUrl: string,
): void {
  const menuItem = targetElement.parentElement?.closest<HTMLElement>(
    "[data-linkedin-post-urn]",
  );
  if (menuItem?.dataset.linkedinPostUrl !== postUrl) {
    return;
  }
  menuItem.dataset.loadState = "success";
  menuItem.setAttribute("aria-disabled", "true");
  const label = targetElement.previousElementSibling;
  if (label) {
    label.textContent = "Saved to Memex";
  }
}
