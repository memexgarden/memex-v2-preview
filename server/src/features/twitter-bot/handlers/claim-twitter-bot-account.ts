import type { Effect } from "effect";
import type { WrapperDeps, WrapperOptions } from "@shared/wrapper.ts";
import type {
  ClaimTwitterBotAccountInput,
  ClaimTwitterBotAccountResult,
} from "../types";

export function claimTwitterBotAccount(
  payload: ClaimTwitterBotAccountInput,
  { twitterBotWorkflow, userId }: WrapperDeps,
): Effect.Effect<ClaimTwitterBotAccountResult, unknown> {
  return twitterBotWorkflow.claimAccount({ payload, userId });
}

export const claimTwitterBotAccountOptions: WrapperOptions = {
  requiresAuth: true,
  requireServerVerifiedAuth: true,
};
