import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { EmojiDataProxyLogic } from "../logic/emoji-data-proxy-logic";

export async function emojiDataProxy(
  _payload: unknown,
  deps: FunctionHandlerDeps,
): Promise<Response> {
  return new EmojiDataProxyLogic({ emojiData: deps.services.emojiData }).proxy(
    deps.request,
  );
}

export const emojiDataProxyOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  skipBodyParsing: true,
  cors: { allowedOrigins: ["*"], allowCredentials: false },
};
