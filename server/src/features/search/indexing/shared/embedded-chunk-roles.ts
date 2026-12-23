import { EMBEDDED_CHUNK_ROLES_BY_TYPE } from "../../types";
import type { PendingEmbedding } from "./types";

type ChunkRole = PendingEmbedding["type"];

export function keepEmbeddedChunkRoles(
  type: keyof typeof EMBEDDED_CHUNK_ROLES_BY_TYPE,
  embeddings: PendingEmbedding[],
): PendingEmbedding[] {
  const roles: ChunkRole[] = EMBEDDED_CHUNK_ROLES_BY_TYPE[type];
  return embeddings.filter((embedding) => roles.includes(embedding.type));
}
