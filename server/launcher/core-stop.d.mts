import type { Effect } from "effect";

type StopPart = {
  name: string;
  close?: (onClosed: () => void) => void;
  finish: Effect.Effect<unknown, unknown>;
};

export function stopParts(input: {
  stages: StopPart[][];
  background: StopPart[];
  limitMs: number;
}): Effect.Effect<number>;
