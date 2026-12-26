import type { MemexV1SourceCollection } from "./contracts";
import type { TestRow } from "./test-migration-database-functions";

const CREATED_AT = 1_700_000_000_000;

function addFirestoreDoc(
  store: Map<string, Map<MemexV1SourceCollection, TestRow[]>>,
  uid: string,
  collection: MemexV1SourceCollection,
  id: string,
  data: Record<string, string | number | boolean>,
) {
  let byCollection = store.get(uid);
  if (!byCollection) {
    byCollection = new Map();
    store.set(uid, byCollection);
  }
  const list = byCollection.get(collection) ?? [];
  byCollection.set(collection, list);
  list.push({
    name: `${collection}/objects/${id}`,
    createTime: "2024-01-02T03:04:05.000Z",
    updateTime: "2024-01-02T03:04:05.000Z",
    fields: Object.fromEntries(
      Object.entries(data).map(([key, value]) => [
        key,
        typeof value === "string"
          ? { stringValue: value }
          : typeof value === "number"
            ? { integerValue: String(value) }
            : { booleanValue: value },
      ]),
    ),
  });
}

export function migrationRestartDocuments(
  legacyUidA: string,
  legacyUidB: string,
) {
  const docsByUid = new Map<string, Map<MemexV1SourceCollection, TestRow[]>>();
  const urlA0 = `https://example.com/${legacyUidA}/0`;
  const urlA1 = `https://example.com/${legacyUidA}/1`;
  const urlB0 = `https://example.com/${legacyUidB}/0`;
  for (const [uid, pageId, url, title, offset] of [
    [legacyUidA, "page-0", urlA0, "Account A Page 0", 0],
    [legacyUidA, "page-1", urlA1, "Account A Page 1", 1_000],
    [legacyUidB, "page-b", urlB0, "Account B Page", 0],
  ] as const) {
    addFirestoreDoc(docsByUid, uid, "personalContentMetadata", pageId, {
      canonicalUrl: url,
      title,
      createdWhen: CREATED_AT + offset,
    });
    addFirestoreDoc(
      docsByUid,
      uid,
      "personalContentLocator",
      `locator-${pageId}`,
      {
        personalContentMetadata: pageId,
        location: url,
        primary: true,
        locationType: "remote",
        locationScheme: "normalized-url-v1",
      },
    );
  }
  const extraDocs: Array<
    [string, MemexV1SourceCollection, string, Record<string, string | number>]
  > = [
    [
      legacyUidA,
      "personalTag",
      "tag-a",
      { name: "Research", createdWhen: CREATED_AT },
    ],
    [
      legacyUidA,
      "personalAnnotation",
      "note-a",
      {
        personalContentMetadata: "page-0",
        comment: "<p>Note 0</p>",
        createdWhen: CREATED_AT,
      },
    ],
    [
      legacyUidA,
      "personalTagConnection",
      "conn-page-a",
      {
        personalTag: "tag-a",
        collection: "personalContentMetadata",
        objectId: "page-0",
      },
    ],
    [
      legacyUidA,
      "personalTagConnection",
      "conn-note-a",
      {
        personalTag: "tag-a",
        collection: "personalAnnotation",
        objectId: "note-a",
      },
    ],
    [
      legacyUidB,
      "personalTag",
      "tag-b",
      { name: "Private B", createdWhen: CREATED_AT },
    ],
    [
      legacyUidB,
      "personalTagConnection",
      "conn-page-b",
      {
        personalTag: "tag-b",
        collection: "personalContentMetadata",
        objectId: "page-b",
      },
    ],
  ];
  for (const [uid, col, id, data] of extraDocs)
    addFirestoreDoc(docsByUid, uid, col, id, data);

  return { docsByUid, urlA0, urlA1, urlB0 };
}
