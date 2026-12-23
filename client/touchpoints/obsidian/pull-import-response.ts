import {
  OBSIDIAN_IMPORT_CONTENT_TYPES,
  type ObsidianImportContentType,
} from "./pull-import-definitions";
import { isRecord, type UnknownRecord } from "./pull-import-values";

type DatabaseRpcErrorLike = {
  code?: unknown;
  message?: unknown;
};

export interface ObsidianPullImportRpcItem {
  rule_id: string;
  rule_order: number;
  content_id: string;
  library_id: string;
  content_type: ObsidianImportContentType;
  updated_at: string;
  metadata: UnknownRecord;
}

export interface ObsidianPullImportRpcResponse {
  items: ObsidianPullImportRpcItem[];
  next_updated_at: string | null;
  blocked_at: string | null;
  has_more: boolean;
}

export function parseRpcResponse(
  rawResponse: unknown,
): ObsidianPullImportRpcResponse {
  const response = isRecord(rawResponse) ? rawResponse : {};
  const rawItems = Array.isArray(response.items) ? response.items : [];

  return {
    items: rawItems
      .map(parseRpcItem)
      .filter((item): item is ObsidianPullImportRpcItem => item != null),
    next_updated_at:
      typeof response.next_updated_at === "string"
        ? response.next_updated_at
        : null,
    blocked_at:
      typeof response.blocked_at === "string" ? response.blocked_at : null,
    has_more:
      typeof response.has_more === "boolean" ? response.has_more : false,
  };
}

function parseRpcItem(rawItem: unknown): ObsidianPullImportRpcItem | null {
  if (!isRecord(rawItem)) {
    return null;
  }

  if (
    typeof rawItem.rule_id !== "string" ||
    typeof rawItem.rule_order !== "number" ||
    typeof rawItem.content_id !== "string" ||
    typeof rawItem.library_id !== "string" ||
    typeof rawItem.content_type !== "string" ||
    typeof rawItem.updated_at !== "string" ||
    !OBSIDIAN_IMPORT_CONTENT_TYPES.includes(
      rawItem.content_type as ObsidianImportContentType,
    )
  ) {
    return null;
  }

  return {
    rule_id: rawItem.rule_id,
    rule_order: rawItem.rule_order,
    content_id: rawItem.content_id,
    library_id: rawItem.library_id,
    content_type: rawItem.content_type as ObsidianImportContentType,
    updated_at: rawItem.updated_at,
    metadata: isRecord(rawItem.metadata) ? rawItem.metadata : {},
  };
}

export function isPullImportAuthRequiredRpcError(error: unknown): boolean {
  if (!isDatabaseRpcErrorLike(error)) {
    return false;
  }

  const code = typeof error.code === "string" ? error.code : "";
  const message = typeof error.message === "string" ? error.message : "";

  return (
    code === "28000" ||
    message.includes(
      "memex_poll_obsidian_imports requires an authenticated user",
    ) ||
    (code === "42501" &&
      message.includes(
        "permission denied for function memex_poll_obsidian_imports",
      ))
  );
}

function isDatabaseRpcErrorLike(error: unknown): error is DatabaseRpcErrorLike {
  return typeof error === "object" && error != null;
}
