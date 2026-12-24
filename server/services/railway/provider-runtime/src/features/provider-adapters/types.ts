import type {
  AiExecution,
  AiExecutionApprovalDecision,
  AiExecutionSessionBinding,
  AiRuntimeCapabilitySnapshot,
  AiRuntimeConnection,
  AiRuntimeProvider,
  NormalizedProviderFrame,
} from "../core/types";
import type { ProcessLaunchSpec } from "../provider-execution/types";

export interface ProviderLaunchContext {
  connection: AiRuntimeConnection;
  execution: AiExecution;
  session: AiExecutionSessionBinding;
  nativeHome: string;
  workspace: string;
  credential: string;
}

export interface ProviderProcessAdapter {
  readonly provider: AiRuntimeConnection["provider"];
  readonly capabilities: AiRuntimeCapabilitySnapshot;
  createSession(context: ProviderLaunchContext): ProviderProtocolSession;
}

export interface ProviderFrameResult extends NormalizedProviderFrame {
  outboundMessages?: unknown[];
}

interface ProviderSteerCommand {
  command: unknown;
  accepted?: Promise<void>;
}

export interface ProviderProtocolSession {
  readonly launchSpec: ProcessLaunchSpec;
  // True once the provider has marked its text as commentary or final answer.
  // Text from other providers streams as it arrives and is reset when it
  // turns out not to be the final answer.
  readonly classifiesMessagePhases?: boolean;
  handleFrame(frame: unknown): ProviderFrameResult;
  encodeApproval(decision: AiExecutionApprovalDecision): unknown;
  prepareSteer(text: string): Promise<ProviderSteerCommand | undefined>;
  encodeCancel(execution: AiExecution): unknown | undefined;
  // Starts one more turn in the same native session after a completed turn,
  // for example to repair rejected citations. Undefined when unsupported.
  prepareFollowUpTurn?(text: string): unknown | undefined;
  // Ends the waits of the session when its run ends.
  close?(): void;
}

export interface ProviderAdapterRegistryInterface {
  get(provider: AiRuntimeProvider): ProviderProcessAdapter;
  list(): ProviderProcessAdapter[];
}
