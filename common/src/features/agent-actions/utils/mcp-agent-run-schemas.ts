import { z } from "zod";

const MCP_MODEL_SELECTION_SCHEMA = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("auto") }),
  z.object({
    kind: z.literal("custom"),
    modelId: z.string().min(1),
    fundingSource: z.literal("byok"),
  }),
]);

export const MCP_LIST_AGENT_THREADS_INPUT_SCHEMA = {
  query: z.string().optional().default(""),
  referenceContentEntityId: z.string().optional(),
  viewIds: z.array(z.string().min(1)).optional(),
  limit: z.number().int().positive().max(100).optional(),
  cursor: z.string().optional(),
};

export const MCP_GET_AGENT_THREAD_INPUT_SCHEMA = {
  threadId: z.string().min(1),
};

export const MCP_DELETE_AGENT_THREAD_INPUT_SCHEMA = {
  threadId: z.string().min(1),
};

export const MCP_START_AGENT_RUN_INPUT_SCHEMA = {
  prompt: z.string().min(1),
  userActionId: z.string().optional(),
  modelSelection: MCP_MODEL_SELECTION_SCHEMA.optional(),
  threadId: z.string().optional(),
  sessionId: z.string().optional(),
  editorContentJson: z.record(z.unknown()).optional(),
  selectedContentIds: z.array(z.string().min(1)).optional(),
  unsavedReferences: z.array(z.record(z.unknown())).optional(),
  executionMode: z.enum(["agent", "direct"]).optional(),
  persistence: z.enum(["persist", "ephemeral"]).optional(),
  options: z.record(z.unknown()).optional(),
};

export const MCP_STEER_AGENT_RUN_INPUT_SCHEMA = {
  runId: z.string().min(1),
  prompt: z.string().min(1),
  userActionId: z.string().optional(),
  modelSelection: MCP_MODEL_SELECTION_SCHEMA.optional(),
  selectedContentIds: z.array(z.string().min(1)).optional(),
};

export const MCP_STREAM_AGENT_RUN_INPUT_SCHEMA = {
  runId: z.string().min(1),
  afterEventIndex: z.number().int().min(-1).optional(),
};

export const MCP_STREAM_AGENT_SESSION_INPUT_SCHEMA = {
  sessionId: z.string().min(1),
  limit: z.number().int().positive().max(500).optional(),
  since: z.string().optional(),
};

export const MCP_LIST_AGENT_RUNS_INPUT_SCHEMA = {
  limit: z.number().int().positive().max(100).optional(),
  status: z
    .enum([
      "queued",
      "running",
      "waiting_for_input",
      "waiting_for_approval",
      "waiting_for_billing",
      "cost_capture_failed",
      "completed",
      "failed",
      "cancelled",
    ])
    .optional(),
};

export const MCP_LIST_AGENT_RUN_EVENTS_INPUT_SCHEMA = {
  runId: z.string().min(1),
  afterEventIndex: z.number().int().min(-1).optional(),
};

export const MCP_LIST_AGENT_RUN_ARTIFACTS_INPUT_SCHEMA = {
  runId: z.string().min(1),
};

export const MCP_CANCEL_AGENT_RUN_INPUT_SCHEMA = {
  runId: z.string().min(1),
};

export const MCP_RESUME_AGENT_RUN_AFTER_BILLING_INPUT_SCHEMA = {
  runId: z.string().min(1),
};

export const MCP_DECIDE_AGENT_APPROVAL_INPUT_SCHEMA = {
  approvalId: z.string().min(1),
  approvedActionIds: z.array(z.string().min(1)),
  decisionNote: z.string().optional(),
};
