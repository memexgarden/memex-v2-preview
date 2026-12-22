import { QDRANT_DENSE_DIMENSIONS } from "./qdrant-search-types";
import type { QdrantHttpRequest } from "./test-qdrant-http";
import type { QdrantPoint, QdrantCondition, QdrantFilter } from "../types";

type QueryBody = {
  query: number[] | { text: string };
  filter: QdrantFilter;
  limit: number;
  score_threshold?: number;
  group_by?: "content_id";
  group_size?: number;
};

type Hit = { id: string; score: number; payload: QdrantPoint["payload"] };

/** A dense vector that points in the direction of the first given numbers. */
export const testVector = (...start: number[]): number[] => [
  ...start,
  ...Array<number>(QDRANT_DENSE_DIMENSIONS - start.length).fill(0),
];

const words = (text: string): string[] =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

function cosine(left: number[], right: number[]): number {
  const dot = (a: number[], b: number[]) =>
    a.reduce((sum, value, index) => sum + value * b[index], 0);
  return dot(left, right) / Math.sqrt(dot(left, left) * dot(right, right));
}

function meets(point: QdrantPoint, condition: QdrantCondition): boolean {
  if ("has_id" in condition) return condition.has_id.includes(point.id);
  if ("key" in condition && "match" in condition) {
    const stored = point.payload[condition.key as keyof QdrantPoint["payload"]];
    const values: unknown[] = Array.isArray(stored) ? stored : [stored];
    const { match } = condition;
    if ("value" in match) return values.includes(match.value);
    if ("any" in match)
      return (match.any as unknown[]).some((value) => values.includes(value));
  }
  if ("must" in condition || "should" in condition || "must_not" in condition)
    return passes(point, condition);
  throw new Error(`No test support for ${JSON.stringify(condition)}`);
}

function passes(point: QdrantPoint, filter: QdrantFilter): boolean {
  return (
    (filter.must ?? []).every((condition) => meets(point, condition)) &&
    (!filter.should?.length ||
      filter.should.some((condition) => meets(point, condition))) &&
    !(filter.must_not ?? []).some((condition) => meets(point, condition))
  );
}

function rank(points: QdrantPoint[], body: QueryBody): Hit[] {
  const { query } = body;
  return points
    .filter((point) => passes(point, body.filter))
    .flatMap((point): Hit[] => {
      let score: number;
      if (Array.isArray(query)) {
        // A point without a dense vector is not part of a dense search.
        if (!point.dense) return [];
        score = cosine(query, point.dense);
      } else {
        const present = words(point.text);
        score = words(query.text).filter((word) =>
          present.includes(word),
        ).length;
        if (score === 0) return [];
      }
      return score < (body.score_threshold ?? -Infinity)
        ? []
        : [{ id: point.id, score, payload: point.payload }];
    })
    .sort((left, right) => right.score - left.score);
}

function answer(points: QdrantPoint[], body: QueryBody): unknown {
  const hits = rank(points, body);
  if (!body.group_by) return { points: hits.slice(0, body.limit) };
  const groups = new Map<string, Hit[]>();
  for (const hit of hits) {
    const group = groups.get(hit.payload.content_id) ?? [];
    if (group.length < (body.group_size ?? 1)) group.push(hit);
    groups.set(hit.payload.content_id, group);
  }
  return {
    groups: [...groups]
      .slice(0, body.limit)
      .map(([id, groupHits]) => ({ id, hits: groupHits })),
  };
}

/**
 * Answers the search requests of `testQdrantHttp` from the points in memory.
 * The keyword score is the number of query words that the text contains.
 */
export const answerFromPoints =
  (points: QdrantPoint[]) =>
  ({ path, body }: QdrantHttpRequest): unknown => {
    if (path.endsWith("/points/query/batch"))
      return (body as { searches: QueryBody[] }).searches.map((search) =>
        answer(points, search),
      );
    if (path.endsWith("/points/query") || path.endsWith("/points/query/groups"))
      return answer(points, body as QueryBody);
    throw new Error(`No test support for ${path}`);
  };
