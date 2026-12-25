import { words } from "./text.ts";

type EmbeddingInput =
  | string
  | string[]
  | { content: { type: string; text?: string; image_url?: unknown }[] }[];

interface EmbeddingRequest {
  model: string;
  input: EmbeddingInput;
  dimensions: number;
}

/** FNV-1a: the same number for the same word in each run and process. */
function hash(word: string): number {
  let value = 0x811c9dc5;
  for (const character of word) {
    value = Math.imul(value ^ character.codePointAt(0)!, 0x01000193) >>> 0;
  }
  return value;
}

/** Texts that share words get close vectors, so a search finds its page. */
function embed(text: string, dimensions: number): number[] {
  const vector = Array.from({ length: dimensions }, () => 0);
  const parts = words(text);
  for (const word of parts.length > 0 ? parts : ["(empty)"]) {
    vector[hash(word) % dimensions]! += 1;
  }
  const length = Math.hypot(...vector);
  return vector.map((value) => value / length);
}

function textsOf(input: EmbeddingInput): string[] {
  if (typeof input === "string") return [input];
  return input.map((entry) =>
    typeof entry === "string"
      ? entry
      : entry.content
          .map((part) => part.text ?? JSON.stringify(part.image_url))
          .join(" "),
  );
}

export function answerEmbeddings({
  model,
  input,
  dimensions,
}: EmbeddingRequest) {
  const texts = textsOf(input);
  return {
    object: "list",
    model,
    data: texts.map((text, index) => ({
      object: "embedding",
      index,
      embedding: embed(text, dimensions),
    })),
    usage: { prompt_tokens: texts.length, total_tokens: texts.length },
  };
}
