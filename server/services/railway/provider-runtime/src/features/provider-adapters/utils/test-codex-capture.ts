import { readFileSync } from "node:fs";

/** Codex app-server output. The file names the version, model and date. */
const capture = JSON.parse(
  readFileSync(
    new URL(
      "../../provider-execution/utils/__fixtures__/codex-commentary-web-search-capture.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { frames: Record<string, unknown>[] };

/** The recorded answer to one of the requests that open a Codex turn. */
export function recordedCodexAnswer(
  requestId: "initialize" | "thread" | "turn",
): Record<string, unknown> {
  const frame = capture.frames.find(({ id }) => id === requestId);
  if (!frame) throw new Error(`The capture has no answer to ${requestId}`);
  return frame;
}
