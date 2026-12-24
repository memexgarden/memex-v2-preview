import { runHandlerEffect } from "../../core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import type { FetchImageProxyInput, FetchImageProxyOutput } from "../types";

export async function fetchImageProxy(
  input: FetchImageProxyInput,
  deps: FunctionHandlerDeps,
): Promise<FetchImageProxyOutput> {
  if (!input.url) {
    throw new Error("URL is required");
  }
  return runHandlerEffect(
    deps.imageProxyWorkflow.execute({ input, getApiUrl: deps.getApiUrl }),
    deps.request,
  );
}

export const fetchImageProxyOptions: FunctionHandlerOptions = {
  requiresAuth: false,
};
