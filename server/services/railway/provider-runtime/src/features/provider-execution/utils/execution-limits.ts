import type { AiExecution } from "../../core/types";
import type { ExecutionAttemptDeps } from "./execution-attempt";

export const STOPPABLE_STATUSES: AiExecution["status"][] = [
  "queued",
  "starting",
  "running",
  "waiting_for_input",
  "waiting_for_approval",
  "waiting_for_authentication",
  "waiting_for_quota",
  "checkpointing",
];

/**
 * Provider CLIs run as this server's own user. One that can still run commands
 * or read files here could read this server's secrets.
 */
export function assertNoLocalTools({
  provider,
  capabilities,
}: Pick<
  ReturnType<ExecutionAttemptDeps["adapters"]["get"]>,
  "provider" | "capabilities"
>): void {
  if (capabilities.supportsShell || capabilities.supportsFilesystem) {
    throw new Error(
      `${provider} runs are turned off until its local tools can be disabled`,
    );
  }
}
