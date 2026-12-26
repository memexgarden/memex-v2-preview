import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { MISSING_IMAGE_URL } from "./test-migration-worker";
import capture from "../../../../../testing/e2e/captures/web-pages-two-domains.json";
import { TestMigrationBackend } from "./test-migration-backend";

const [echidna, meter] = capture.pages;
export const quote = "Their young are called puggles.";

// Public row 305 of server/database/seed/landing-demo-diverse-library.sql.
// The tag names come from that seed (science) and server/database/seed/seed.sql (research).
const museum = {
  url: "https://en.wikipedia.org/wiki/German_Museum_of_Technology",
  title: "German Museum of Technology - Wikipedia",
  html: readFileSync(
    new URL(
      "../../../../database/seed/object-storage/content-bodies/2f442037-aa3d-5eb8-a43f-91e452f387e4/html/abff67af90fae6f905f9211b521c3cff5ed577f1d7fdd89eecae1758fee7a4e4.html",
      import.meta.url,
    ),
    "utf8",
  ),
};

// Load public page captures into the migration fixture's in-memory store.
// Account membership and links are local. The note quotes the Echidna capture.
function library(params: {
  pages: typeof capture.pages;
  capturedAt: string;
  tag: string;
  taggedPage: (typeof capture.pages)[number];
  note?: string;
}) {
  const backend = new TestMigrationBackend();
  const createdWhen = Date.parse(params.capturedAt);
  for (const page of params.pages) {
    const id = new URL(page.url).hostname;
    backend.addDocument("personalContentMetadata", id, {
      canonicalUrl: page.url,
      title: page.title,
      createdWhen,
      updatedWhen: createdWhen,
    });
  }
  backend.addDocument("personalTag", params.tag, {
    name: params.tag,
    createdWhen,
    updatedWhen: createdWhen,
  });
  const pageId = new URL(params.taggedPage.url).hostname;
  backend.addDocument("personalTagConnection", pageId, {
    personalTag: params.tag,
    collection: "personalContentMetadata",
    objectId: pageId,
  });
  if (params.note) {
    if (!params.taggedPage.html.includes(params.note))
      throw new Error("Missing quote in captured page");
    backend.addDocument("personalAnnotation", "puggles", {
      personalContentMetadata: pageId,
      comment: params.note,
      createdWhen,
      updatedWhen: createdWhen,
    });
    backend.addDocument("personalTagConnection", "puggles", {
      personalTag: params.tag,
      collection: "personalAnnotation",
      objectId: "puggles",
    });
  }
  return { backend, pages: params.pages };
}

export function migrationRestartDocuments({
  backend,
  legacyUidA,
  legacyUidB,
}: {
  backend: TestMigrationBackend;
  legacyUidA: string;
  legacyUidB: string;
}) {
  const a = library({
    pages: [meter!, echidna!],
    capturedAt: capture.source.capturedAt,
    tag: "science",
    taggedPage: echidna!,
    note: quote,
  });
  const b = library({
    pages: [museum],
    capturedAt: "2026-10-17T23:00:00.000Z",
    tag: "research",
    taggedPage: museum,
  });
  // Discovery checks DNS before fetch. Keep every icon lookup in the local fixture.
  const iconHosts = [
    "duckduckgo.com",
    ...[...a.pages, ...b.pages].flatMap(({ url }) => {
      const host = new URL(url).hostname;
      return [host, `www.${host}`];
    }),
  ];
  const hosts = [process.env.MEMEX_OUTBOUND_PRIVATE_HOSTS, ...iconHosts];
  vi.stubEnv("MEMEX_OUTBOUND_PRIVATE_HOSTS", hosts.filter(Boolean).join(","));
  for (const host of iconHosts)
    backend.routes.set(
      `https://${host}/`,
      backend.routes.get(MISSING_IMAGE_URL)!,
    );

  function account(uid: string) {
    if (uid === legacyUidA) return a;
    if (uid === legacyUidB) return b;
    throw new Error("Unknown migration account");
  }
  return {
    urlsA: a.pages.map((page) => page.url),
    taggedUrl: echidna!.url,
    account,
  };
}
