// @vitest-environment node
import { Cause } from "effect";
import { expect, it } from "vitest";
import { z } from "zod";
import { reportableFailure } from "../../error-handling/utils/failure-report";
import {
  AIProviderConnectionRequiredError,
  isAIProviderConnectionRequiredError,
} from "./ai-connection-errors";
import {
  deserializeRpcError,
  serializeRpcError,
  type RpcErrorResponse,
} from "./serialize-error";

function roundTrip(error: unknown) {
  const json = JSON.stringify(serializeRpcError(error));
  const response: RpcErrorResponse = JSON.parse(json);
  return deserializeRpcError(response.error);
}

it("keeps the provider connection prompt and code without its private details", () => {
  const original = new AIProviderConnectionRequiredError(undefined, "codex");
  const cause = new Error(import.meta.url);
  Object.assign(original, { cause, token: cause.message, payload: cause });
  expect(serializeRpcError(original)).toStrictEqual({
    error: { message: original.message, errorCode: original.errorCode },
  });
  const received = roundTrip(original);
  expect(isAIProviderConnectionRequiredError(received)).toBe(true);
  expect(received.message).toBe(original.message);
  expect(received.cause).toBeUndefined();
  expect(original.cause).toBe(cause);
});

it("accepts legacy strings and envelopes without inferring a type from prose", () => {
  const message = new Cause.TimeoutError().name;
  expect(deserializeRpcError(message)).toEqual(new Error(message));
  expect(deserializeRpcError({ message }).name).toBe("Error");
  expect(deserializeRpcError(undefined).message).toBe("Unknown RPC error");
});

it("keeps an Effect timeout distinct from an ordinary failure", () => {
  const timeout = new Cause.TimeoutError();
  expect(roundTrip(timeout).name).toBe(timeout.name);
});

it("does not stringify opaque failures", () => {
  expect(roundTrip({ toString: () => import.meta.url }).message).toBe(
    "Unknown RPC error",
  );
});

it("does not send credentials in messages or codes", () => {
  const privateValue = import.meta.url;
  const error = new Error(`Authorization: Bearer ${privateValue}`);
  Object.assign(error, { errorCode: error.message });
  expect(JSON.stringify(serializeRpcError(error))).not.toContain(privateValue);
});

it("keeps failure categories without sending validation details or defect text", () => {
  const original = new AIProviderConnectionRequiredError();
  const validation = z.never().safeParse(original.message, {
    errorMap: () => ({ message: original.message }),
  });
  if (validation.success) throw new Error("Expected a validation error");
  const defect = Object.assign(new Error(original.message), { name: "Defect" });
  for (const error of [validation.error, defect]) {
    expect(reportableFailure(roundTrip(error))?.kind).toBe(
      reportableFailure(error)?.kind,
    );
    expect(roundTrip(error).message).not.toContain(original.message);
  }
});

it("does not forward a raw JSON body or a stack used as the message", () => {
  const error = new AIProviderConnectionRequiredError(undefined, "codex");
  for (const message of [JSON.stringify(error), error.stack]) {
    expect(roundTrip(new Error(message)).message).toBe("Unknown RPC error");
  }
});
