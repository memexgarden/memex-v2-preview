import { describe, expect, test } from "vitest";
import { stripRedundantDocumentConditions } from "./qdrant-document-conditions";

const user = { key: "user_ids", match: { value: "user-1" } };
const page = { key: "content_id", match: { any: ["page-1"] } };
const chunk = { key: "chunk_type", match: { value: "title" } };
const revision = { key: "revision", range: { gte: 2 } };

describe("the chunk filter of a found document", () => {
  test("is empty when each condition is about the document", () => {
    expect(
      stripRedundantDocumentConditions({
        must: [user, { should: [page, { is_empty: { key: "user_ids" } }] }],
        should: [page, { is_null: { key: "content_id" } }],
        must_not: [{ must: [page] }],
      }),
    ).toBeUndefined();
  });

  test("keeps the chunk conditions", () => {
    expect(
      stripRedundantDocumentConditions({
        must: [user, chunk, { has_id: ["chunk-1"] }],
        should: [page, revision],
        must_not: [page, revision],
      }),
    ).toEqual({
      must: [chunk, { has_id: ["chunk-1"] }],
      should: [page, revision],
      must_not: [revision],
    });
  });

  test("flattens a nested list of required conditions only", () => {
    expect(
      stripRedundantDocumentConditions({
        must: [{ must: [user, chunk] }, { should: [chunk, page] }],
      }),
    ).toEqual({ must: [chunk, { should: [chunk, page] }] });
  });
});
