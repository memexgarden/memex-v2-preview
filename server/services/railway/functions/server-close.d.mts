import type { Server } from "node:http";
import type { Effect } from "effect";

export function createServerClose(server: Server): Effect.Effect<void>;
