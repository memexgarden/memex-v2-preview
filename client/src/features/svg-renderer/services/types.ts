import type { Effect } from "effect";
export interface SvgRendererServiceInterface {
  fetchSvg(url: string, signal: AbortSignal): Effect.Effect<string, unknown>;
}
