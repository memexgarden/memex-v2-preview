import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  getRecord,
  getString,
  getStringPreservingWhitespace,
} from "../../core/utils/record-fields";
import { isProviderWebSearchEnabled } from "./provider-runtime-adapter";
import type {
  AiExecutionApprovalDecision,
  AiExecution,
} from "../../core/types";
import { buildCurrentTurn } from "./prompt";
import type { CodexSessionStateStorageInterface } from "../../provider-state/types";
import { codexCapabilities } from "./codex-capabilities";
import { getMcpToolFailureMessage } from "./codex-app-server-adapter-helpers";
import {
  codexInterruptMessage,
  codexLaunchArgs,
  codexThreadMessage,
  codexTurnMessage,
} from "../utils/codex-messages";
import type { ProcessLaunchSpec } from "../../provider-execution/types";
import type {
  ProviderFrameResult,
  ProviderLaunchContext,
  ProviderProtocolSession,
  ProviderProcessAdapter,
} from "../types";

const STEERING_RESPONSE_TIMEOUT_MS = 10_000;

type CodexNativeApproval = {
  requestId: string | number;
  responseKind: "decision" | "mcp_elicitation";
};

export class CodexProtocolSession implements ProviderProtocolSession {
  readonly launchSpec: ProcessLaunchSpec;
  // ChatGPT Codex labels each agent message as commentary or final answer.
  // Models behind OpenRouter send no label, so their text streams unlabelled.
  get classifiesMessagePhases(): boolean {
    return this.agentMessagePhases.size > 0;
  }
  private readonly turnInput: string;
  private threadId?: string;
  private turnId?: string;
  // Stop pressed before Codex returned the turn id: interrupt on turn start.
  private cancelRequested = false;
  private readonly agentMessagePhases = new Map<
    string,
    "commentary" | "final_answer"
  >();
  private readonly nativeApprovals = new Map<string, CodexNativeApproval>();
  private steeringReady = Promise.withResolvers<void>();
  private readonly pendingSteeringResponses = new Map<
    string,
    {
      resolve: () => void;
      reject: (error: Error) => void;
      timeout: ReturnType<typeof setTimeout>;
    }
  >();

  constructor(private readonly context: ProviderLaunchContext) {
    this.turnInput = buildCurrentTurn(context.execution.request);
    this.launchSpec = {
      command: "codex",
      args: codexLaunchArgs({ webSearch: isProviderWebSearchEnabled(context) }),
      cwd: context.workspace,
      env: this.authEnv(context),
      initialMessages: [
        {
          jsonrpc: "2.0",
          id: "initialize",
          method: "initialize",
          params: {
            clientInfo: {
              name: "memex-provider-runtime",
              version: "0.0.1",
            },
          },
        },
      ],
    };
  }

  private authEnv(context: ProviderLaunchContext): Record<string, string> {
    // `none` gives Codex no local exec environment, which also removes
    // apply_patch, the one file tool that has no feature flag.
    return { CODEX_HOME: context.nativeHome, CODEX_EXEC_SERVER_URL: "none" };
  }

  handleFrame(frame: unknown): ProviderFrameResult {
    const record = getRecord(frame);
    const method = getString(record, "method");
    const params = getRecord(record.params);
    const result = getRecord(record.result);
    const responseError = getRecord(record.error);

    const responseId = typeof record.id === "string" ? record.id : undefined;
    const pendingSteer = responseId
      ? this.pendingSteeringResponses.get(responseId)
      : undefined;
    if (responseId && pendingSteer) {
      clearTimeout(pendingSteer.timeout);
      this.pendingSteeringResponses.delete(responseId);
      if (Object.keys(responseError).length > 0) {
        pendingSteer.reject(
          new Error(
            getString(responseError, "message") ??
              "Codex rejected the steering message",
          ),
        );
      } else {
        pendingSteer.resolve();
      }
      return { events: [] };
    }
    if (responseId && Object.keys(responseError).length > 0) {
      const message =
        getString(responseError, "message") ??
        `Codex rejected the ${responseId} request`;
      return this.error(
        message,
        /mcp/i.test(message) ? "mcp_failed" : "internal_error",
      );
    }
    if (record.id === "initialize") {
      return {
        events: [],
        outboundMessages: [codexThreadMessage(this.context)],
      };
    }
    if (record.id === "thread") {
      const thread = getRecord(result.thread);
      this.threadId =
        getString(thread, "id") ?? getString(result, "threadId", "id");
      if (!this.threadId) {
        return this.error("Codex did not return a thread id");
      }
      return {
        events: [],
        nativeSessionId: this.threadId,
        outboundMessages: [
          this.startTurnMessage(this.threadId, this.turnInput),
        ],
      };
    }
    if (record.id === "turn") {
      const turn = getRecord(result.turn);
      this.turnId = getString(turn, "id") ?? getString(result, "turnId", "id");
      if (!this.turnId) {
        return this.error("Codex did not return a turn id");
      }
      this.steeringReady.resolve();
      return {
        events: [],
        nativeExecutionId: this.turnId,
        outboundMessages: this.cancelRequested
          ? [codexInterruptMessage(this.threadId!, this.turnId)]
          : undefined,
      };
    }

    if (method === "item/agentMessage/delta") {
      const itemId = getString(params, "itemId");
      if (!itemId) {
        return this.error(
          "Codex returned an agent message delta without an item id",
        );
      }
      return this.event({
        type: "message_delta",
        messageId: itemId,
        text: getStringPreservingWhitespace(params, "delta", "text") ?? "",
        phase: this.agentMessagePhases.get(itemId),
      });
    }
    if (method === "item/reasoning/summaryTextDelta") {
      // The reasoning summary Codex exposes for display, not raw reasoning.
      const itemId = getString(params, "itemId") ?? "reasoning";
      const summaryIndex = params.summaryIndex;
      return this.event({
        type: "reasoning_delta",
        messageId: `${itemId}:${typeof summaryIndex === "number" ? summaryIndex : 0}`,
        text: getStringPreservingWhitespace(params, "delta") ?? "",
      });
    }
    if (method === "item/started" || method === "item/completed") {
      const item = getRecord(params.item);
      const itemType = getString(item, "type");
      if (itemType === "commandExecution" || itemType === "mcpToolCall") {
        const toolCallId = getString(item, "id") ?? `tool:${Date.now()}`;
        return method === "item/started"
          ? this.event({
              type: "tool_call_started",
              toolCall: {
                id: toolCallId,
                name: getString(item, "tool", "name", "command") ?? itemType,
                providerToolName: itemType,
                input: item as never,
              },
            })
          : this.event({
              type: "tool_call_completed",
              result: {
                toolCallId,
                status: (() => {
                  const status = getString(item, "status");
                  if (status === "completed") {
                    return "completed" as const;
                  }
                  if (status === "failed") {
                    return "failed" as const;
                  }
                  if (status === "cancelled") {
                    return "cancelled" as const;
                  }
                  return "unknown" as const;
                })(),
                output: item as never,
                ...(getString(item, "status") === "completed"
                  ? {}
                  : {
                      error: {
                        code:
                          itemType === "mcpToolCall"
                            ? "mcp_failed"
                            : "tool_failed",
                        message:
                          getMcpToolFailureMessage(item) ??
                          `${getString(item, "tool", "name", "command") ?? itemType} ended with status ${getString(item, "status") ?? "unknown"}`,
                        retryable: false,
                      },
                    }),
              },
            });
      }
      if (itemType === "agentMessage") {
        const itemId = getString(item, "id");
        if (!itemId) {
          return this.error(
            "Codex returned an agent message without an item id",
          );
        }
        const phase = getString(item, "phase");
        if (phase === "commentary" || phase === "final_answer") {
          this.agentMessagePhases.set(itemId, phase);
        }
        if (method === "item/started") return { events: [] };
        return this.event({
          type: "message_completed",
          messageId: itemId,
          text: getStringPreservingWhitespace(item, "text") ?? "",
          phase: this.agentMessagePhases.get(itemId),
        });
      }
    }
    if (
      method === "item/commandExecution/requestApproval" ||
      method === "item/mcpToolCall/requestApproval"
    ) {
      const approvalId = randomUUID();
      if (typeof record.id === "string" || typeof record.id === "number") {
        this.nativeApprovals.set(approvalId, {
          requestId: record.id,
          responseKind: "decision",
        });
      }
      return this.event({
        type: "approval_requested",
        approval: {
          id: approvalId,
          title: "Codex requests approval",
          action: params as never,
          metadata: { nativeRequestId: String(record.id ?? "") },
        },
      });
    }
    if (method === "mcpServer/elicitation/request") {
      const metadata = getRecord(params._meta);
      if (getString(metadata, "codex_approval_kind") !== "mcp_tool_call") {
        return this.error(
          `Codex requested an unsupported MCP ${getString(params, "mode") ?? "form"} elicitation`,
          "mcp_failed",
        );
      }
      if (typeof record.id !== "string" && typeof record.id !== "number") {
        return this.error(
          "Codex requested MCP tool approval without a request id",
          "mcp_failed",
        );
      }
      const approvalId = randomUUID();
      this.nativeApprovals.set(approvalId, {
        requestId: record.id,
        responseKind: "mcp_elicitation",
      });
      return this.event({
        type: "approval_requested",
        approval: {
          id: approvalId,
          title:
            getString(params, "message") ?? "Codex requests MCP tool approval",
          action: {
            serverName: getString(params, "serverName"),
            toolDescription: getString(metadata, "tool_description"),
            toolParams: metadata.tool_params,
          } as never,
          metadata: {
            nativeRequestId: String(record.id),
            nativeRequestKind: "mcp_elicitation",
          },
        },
      });
    }
    if (
      method === "mcpServer/startupStatus/updated" &&
      getString(params, "status") === "failed"
    ) {
      const serverName = getString(params, "name") ?? "unknown";
      const detail = getString(params, "error");
      return this.error(
        `Codex MCP server ${serverName} failed to start${
          detail ? `: ${detail}` : ""
        }`,
        "mcp_failed",
      );
    }
    if (method === "turn/completed") {
      const turn = getRecord(params.turn);
      const status = getString(turn, "status");
      if (status !== "completed") {
        const errorMessage = getString(getRecord(turn.error), "message");
        return {
          ...this.error(
            errorMessage ??
              `Codex turn ended with status ${status ?? "unknown"}`,
          ),
          terminalStatus:
            status === "interrupted"
              ? "interrupted"
              : status === "cancelled"
                ? "cancelled"
                : "failed",
        };
      }
      return {
        events: [],
        terminalStatus: "completed",
      };
    }
    if (method === "error") {
      if (params.willRetry === true) {
        return { events: [] };
      }
      return this.error(
        getString(getRecord(params.error), "message") ??
          getString(params, "message") ??
          "Codex runtime error",
      );
    }
    return { events: [] };
  }

  encodeApproval(decision: AiExecutionApprovalDecision): unknown {
    const nativeApproval = this.nativeApprovals.get(decision.approvalId);
    if (nativeApproval?.responseKind === "mcp_elicitation") {
      return {
        jsonrpc: "2.0",
        id: nativeApproval.requestId,
        result:
          decision.decision === "approved"
            ? { action: "accept", content: {} }
            : { action: "decline" },
      };
    }
    return {
      jsonrpc: "2.0",
      id: nativeApproval?.requestId ?? decision.approvalId,
      result: {
        decision: decision.decision === "approved" ? "accept" : "decline",
      },
    };
  }

  async prepareSteer(text: string) {
    await this.waitUntilSteeringReady();
    if (!this.threadId || !this.turnId) {
      throw new Error("Codex steering is not ready");
    }
    const requestId = `steer:${this.turnId}:${randomUUID()}`;
    const {
      promise: accepted,
      resolve,
      reject,
    } = Promise.withResolvers<void>();
    const timeout = setTimeout(() => {
      this.pendingSteeringResponses.delete(requestId);
      reject(new Error("Codex did not acknowledge the steering message"));
    }, STEERING_RESPONSE_TIMEOUT_MS);
    timeout.unref();
    this.pendingSteeringResponses.set(requestId, {
      resolve,
      reject,
      timeout,
    });
    void accepted.catch(() => undefined);
    return {
      command: {
        jsonrpc: "2.0",
        id: requestId,
        method: "turn/steer",
        params: {
          threadId: this.threadId,
          expectedTurnId: this.turnId,
          input: [{ type: "text", text }],
        },
      },
      accepted,
    };
  }

  private async waitUntilSteeringReady(): Promise<void> {
    if (this.turnId) return;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.steeringReady.promise,
        new Promise<void>((_resolve, reject) => {
          timeout = setTimeout(
            () => reject(new Error("Codex did not become ready for steering")),
            STEERING_RESPONSE_TIMEOUT_MS,
          );
          timeout.unref();
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  encodeCancel(_execution: AiExecution): unknown | undefined {
    if (!this.threadId || !this.turnId) {
      this.cancelRequested = true;
      return undefined;
    }
    return codexInterruptMessage(this.threadId, this.turnId);
  }

  prepareFollowUpTurn(text: string): unknown | undefined {
    if (!this.threadId) return undefined;
    this.turnId = undefined;
    this.steeringReady = Promise.withResolvers<void>();
    return this.startTurnMessage(this.threadId, text);
  }

  private startTurnMessage(threadId: string, text: string): unknown {
    return codexTurnMessage({
      request: this.context.execution.request,
      threadId,
      text,
    });
  }

  private event(
    event: ProviderFrameResult["events"][number],
  ): ProviderFrameResult {
    return { events: [event] };
  }

  private error(
    message: string,
    code: "internal_error" | "mcp_failed" = "internal_error",
  ): ProviderFrameResult {
    return {
      events: [
        {
          type: "error",
          error: {
            code,
            message,
            retryable: false,
          },
        },
      ],
      terminalStatus: "failed",
    };
  }
}

export class CodexAppServerAdapter implements ProviderProcessAdapter {
  readonly provider = "codex" as const;
  readonly capabilities = codexCapabilities;

  constructor(
    private readonly command: string,
    private readonly state: Pick<
      CodexSessionStateStorageInterface,
      "rebaseRolloutPaths"
    >,
  ) {}

  createSession(context: ProviderLaunchContext): ProviderProtocolSession {
    if (context.session.nativeSessionId) {
      this.state.rebaseRolloutPaths(context.nativeHome);
    }
    // Homes saved while the shell was on may hold a planted config that
    // starts local MCP servers or exec environments. Memex needs neither.
    for (const file of ["config.toml", "environments.toml"]) {
      rmSync(join(context.nativeHome, file), { force: true });
    }
    const session = new CodexProtocolSession(context);
    session.launchSpec.command = this.command;
    if (context.connection.authMode === "api_key") {
      session.launchSpec.secretEnv = {
        OPENAI_API_KEY: context.credential,
      };
    }
    return session;
  }
}
