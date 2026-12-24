import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

const ALLOWED_EMOJI_DATA_FILES = new Set(["data.json", "messages.json"]);
const ALLOWED_EMOJI_DATA_LOCALES = new Set([
  "bn",
  "da",
  "de",
  "en-gb",
  "en",
  "es-mx",
  "es",
  "et",
  "fi",
  "fr",
  "hi",
  "hu",
  "it",
  "ja",
  "ko",
  "lt",
  "ms",
  "nb",
  "nl",
  "pl",
  "pt",
  "ru",
  "sv",
  "th",
  "uk",
  "vi",
  "zh-hant",
  "zh",
]);

function getEmojiDataPathParts(requestUrl: string): {
  locale: string;
  fileName: string;
} | null {
  const url = new URL(requestUrl);
  const parts = url.pathname.split("/").filter(Boolean);
  const functionNameIndex = parts.lastIndexOf("emoji-data");
  const pathParts =
    functionNameIndex >= 0 ? parts.slice(functionNameIndex + 1) : parts;

  if (pathParts.length !== 2) return null;

  const [locale, fileName] = pathParts.map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });

  if (
    !ALLOWED_EMOJI_DATA_LOCALES.has(locale) ||
    !ALLOWED_EMOJI_DATA_FILES.has(fileName)
  ) {
    return null;
  }

  return { locale, fileName };
}

type EmojiDataProxyLogicDeps = Pick<
  FunctionHandlerDeps["services"],
  "emojiData"
>;

export class EmojiDataProxyLogic extends Logic<
  EmojiDataProxyLogicDeps,
  Record<string, never>
> {
  constructor(deps: EmojiDataProxyLogicDeps) {
    super({ deps, initialState: {} });
  }

  proxy(request: Request): Effect.Effect<Response, unknown> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return Effect.succeed(
        new Response(null, {
          status: 405,
          headers: { Allow: "GET, HEAD" },
        }),
      );
    }

    const pathParts = getEmojiDataPathParts(request.url);
    if (!pathParts) {
      return Effect.succeed(
        new Response(JSON.stringify({ error: "Invalid emoji data path" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }

    return this.deps.emojiData.fetchEmojiData({
      ...pathParts,
      method: request.method === "HEAD" ? "HEAD" : "GET",
      ifNoneMatch: request.headers.get("if-none-match"),
      ifModifiedSince: request.headers.get("if-modified-since"),
    });
  }
}
