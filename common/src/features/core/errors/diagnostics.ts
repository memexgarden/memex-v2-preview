import type { ErrorReport } from "./types.js";

export function diagnosticText(value: string): string {
  return value
    .replace(
      /\b(?:authorization|cookie|set-cookie|password|secret|token|api[-_]?key)\s*["']?\s*[:=].*/gi,
      "[redacted]",
    )
    .replace(
      /\b(?:basic|bearer)\s+\S+|\b[a-z][\w+.-]{0,20}:\/\/\S+|(?<!\S)\S+@\S+|\beyJ[\w-]+\.[\w-]+\.[\w-]+|\b(?:sk-|ghp_|github_pat_)[\w-]+/gi,
      "[redacted]",
    )
    .replace(/(^|\s)(\/[^\s?#]*)[?#]\S*/g, "$1$2")
    .replace(/\?[\w.-]+=[^\s]*/g, "");
}

export function diagnosticKey(key: string): string {
  return diagnosticText(key.replace(/[?#].*/s, "")).slice(0, 500);
}

export function logFields(fields?: Record<string, unknown>) {
  const { status, method, requestId, durationMs, port } = diagnosticFields({
    status: fields?.status,
    method: fields?.method,
    requestId: fields?.requestId,
    durationMs: fields?.durationMs,
    port: fields?.port,
  });
  return { status, method, requestId, durationMs, port };
}

function route(value: string) {
  if (!value.startsWith("/") || value.startsWith("//")) {
    return null;
  }
  return (
    value
      .split(/[?#]/, 1)[0]
      ?.split("/")
      .map((part) => (/^[a-z][a-z-]{0,30}$/.test(part) || !part ? part : ":id"))
      .join("/") ?? null
  );
}

export function diagnosticFields(fields: Record<string, unknown> = {}) {
  const result: Record<string, unknown> = {};
  for (const key of ["status", "line", "column", "durationMs", "port"]) {
    if (Number.isSafeInteger(fields[key])) {
      result[key] = fields[key];
    }
  }
  const { method, path, requestId, code, stack } = fields;
  if (
    typeof method === "string" &&
    /^(GET|HEAD|PUT|POST|DELETE|PATCH|OPTIONS)$/.test(method)
  ) {
    result.method = method;
  }
  if (typeof path === "string") {
    result.path = route(path);
  }
  if (
    typeof requestId === "string" &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(requestId)
  ) {
    result.requestId = requestId;
  }
  if (typeof code === "string" && /^[A-Z_]{1,48}$/.test(code)) {
    result.code = code;
  }
  if (typeof stack === "string") {
    // Keep source positions without the exception text, URLs or local filenames.
    result.stack = stack
      .split("\n")
      .slice(0, 24)
      .flatMap((line) => line.match(/:\d+:\d+\)?$/)?.[0] ?? [])
      .join("\n");
  }
  return result;
}

export function privateReport(report: ErrorReport): ErrorReport {
  return {
    level: report.level,
    source: report.source,
    key: diagnosticKey(report.key),
    title: diagnosticText(report.title),
    message: diagnosticText(report.message),
    path: report.path ? route(report.path) : null,
    details: report.details ? diagnosticFields(report.details) : null,
  };
}
