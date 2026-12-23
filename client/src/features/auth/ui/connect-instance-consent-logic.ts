import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import type { ConnectInstanceFrameMessage } from "@app/common/features/core/utils/instance/memex-services-contracts";
import type { ConnectSelfHostedInstanceRequest } from "@app/common/features/memex-services/types";
import type { ConnectInstanceApprovalBackgroundRemoteInterface } from "@/features/auth/logic/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";

type Dependencies = Pick<
  OptionsContextType["bgModules"],
  "entitlements" | "errorHandling"
> & {
  connectInstanceApproval: ConnectInstanceApprovalBackgroundRemoteInterface;
  initialInputs: { request: ConnectSelfHostedInstanceRequest };
};

type State = {
  /** The person approved this instance before, so the page does not ask again. */
  approved: boolean;
  connectState: TaskState;
  connectError: string | null;
  balanceMicros: number;
};

/** Lets a self-hosted instance spend the credits of the signed-in account. */
export class ConnectInstanceConsentLogic extends Logic<Dependencies, State> {
  constructor(deps: Dependencies) {
    super({
      deps,
      initialState: {
        approved: deps.connectInstanceApproval.isApproved(
          deps.initialInputs.request,
        ),
        connectState: "pristine",
        connectError: null,
        balanceMicros: 0,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    if (this.state.approved) await this.connect();
  }

  connect = async (): Promise<void> => {
    const { signal } = this;
    const { request } = this.currentInputs;
    await this.executeTask("connect", () =>
      Effect.gen({ self: this }, function* () {
        const { balanceMicros } = yield* Effect.tryPromise({
          try: () =>
            this.deps.entitlements.connectSelfHostedInstance({
              instanceId: request.instanceId,
              tokenDigest: request.tokenDigest,
            }),
          catch: (error) => error,
        });
        if (signal.aborted) return;
        yield* Effect.try({
          try: () => {
            this.deps.connectInstanceApproval.approve(request);
            this.setState({ balanceMicros });
            this.tellInstance({ type: "memex-services:connected" });
          },
          catch: (error) => error,
        });
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => this.reportConnectFailure(error)),
        ),
        // Rule W: a submitted connection and its failure report finish also when the page closes.
        Effect.uninterruptible,
      ),
    );
  };

  private reportConnectFailure(error: unknown): void {
    this.deps.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context: "connect self-hosted instance", errorClass: "red" },
    });
  }

  /** The account has credits: the instance closes the frame. */
  finish = (): void => {
    this.tellInstance({ type: "memex-services:done" });
  };

  private tellInstance(message: ConnectInstanceFrameMessage): void {
    window.parent.postMessage(
      message,
      this.currentInputs.request.instanceOrigin,
    );
  }
}
