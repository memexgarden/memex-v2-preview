import { generateKeyPairSync } from "node:crypto";
import {
  MEMEX_V1_FIREBASE_PROJECT_ID,
  type MemexV1SourceCollection,
} from "./contracts";
import {
  databaseFunctions,
  newProcessingRequest,
  type TestRow,
} from "./test-migration-database-functions";

type Reply = { status?: number; body?: BodyInit | null; type?: string };

const SINGLE_ROW = "application/vnd.pgrst.object+json";
const CONTROL_PARAMETERS = new Set([
  "select",
  "order",
  "limit",
  "offset",
  "columns",
  "on_conflict",
]);

function matchesFilter(value: unknown, filter: string): boolean {
  if (filter.startsWith("not.")) return !matchesFilter(value, filter.slice(4));
  const split = filter.indexOf(".");
  const operator = filter.slice(0, split);
  const operand = filter.slice(split + 1);
  if (operator === "is") return String(value ?? null) === operand;
  if (value == null) return false;
  const text = String(value);
  switch (operator) {
    case "eq":
      return text === operand;
    case "neq":
      return text !== operand;
    case "gt":
      return text > operand;
    case "gte":
      return text >= operand;
    case "in":
      return operand
        .slice(1, -1)
        .split(",")
        .map((item) => item.replace(/^"|"$/g, ""))
        .includes(text);
    default:
      throw new Error(`Unsupported test database filter: ${filter}`);
  }
}

/** Reads a column, or a `column->key->>key` path in a JSON column. */
function readColumn(row: TestRow, column: string): unknown {
  const [name, ...path] = column.split(/->>?/);
  return path.reduce<unknown>(
    (value, key) => (value as TestRow | null | undefined)?.[key],
    row[name],
  );
}

function matchesParameter(row: TestRow, key: string, filter: string): boolean {
  if (key !== "or") return matchesFilter(readColumn(row, key), filter);
  return filter
    .slice(1, -1)
    .split(",")
    .some((alternative) => {
      const split = alternative.indexOf(".");
      return matchesFilter(
        readColumn(row, alternative.slice(0, split)),
        alternative.slice(split + 1),
      );
    });
}

function json(value: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * Holds the database rows and the V1 Firestore documents in memory and answers
 * the worker's network requests from them, so a test can run the real worker
 * and read the rows that it leaves.
 */
export class TestMigrationBackend {
  readonly tables = new Map<string, TestRow[]>();
  readonly documents = new Map<MemexV1SourceCollection, TestRow[]>();
  readonly requests: Array<{ method: string; url: string; body: unknown }> = [];
  readonly routes = new Map<string, () => Reply | Promise<Reply>>();
  readonly serviceAccountJson = JSON.stringify({
    project_id: MEMEX_V1_FIREBASE_PROJECT_ID,
    client_email: `migration@${MEMEX_V1_FIREBASE_PROJECT_ID}.iam.gserviceaccount.com`,
    private_key: generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    }).privateKey,
  });

  rows(table: string): TestRow[] {
    const rows = this.tables.get(table) ?? [];
    this.tables.set(table, rows);
    return rows;
  }

  addDocument(
    collection: MemexV1SourceCollection,
    id: string,
    data: Record<string, string | number | boolean>,
  ): void {
    const documents = this.documents.get(collection) ?? [];
    this.documents.set(collection, documents);
    documents.push({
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

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = await request.text();
    let body: unknown = text || null;
    try {
      body = JSON.parse(text);
    } catch {
      // Form posts and uploads are not JSON.
    }
    this.requests.push({ method: request.method, url: request.url, body });
    for (const [prefix, route] of this.routes) {
      if (!request.url.startsWith(prefix)) continue;
      const reply = await route();
      return new Response(reply.body ?? null, {
        status: reply.status ?? 200,
        headers: { "content-type": reply.type ?? "application/json" },
      });
    }
    if (url.hostname === "oauth2.googleapis.com")
      return json({ access_token: "access" });
    if (url.hostname === "identitytoolkit.googleapis.com")
      return json({ idToken: "identity", expiresIn: "3600" });
    if (url.hostname === "firestore.googleapis.com") {
      const collection = url.pathname.split("/").at(-3);
      return json({
        documents:
          this.documents.get(collection as MemexV1SourceCollection) ?? [],
      });
    }
    const path = url.pathname.split("/rest/")[1]?.replace(/^v1\//, "");
    if (!path) throw new Error(`Unexpected request: ${request.url}`);
    if (path.startsWith("rpc/")) {
      const name = path
        .slice(4)
        .replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
      const databaseFunction = databaseFunctions[name];
      if (!databaseFunction)
        throw new Error(`Unexpected database function: ${path}`);
      const result = await databaseFunction(
        (table) => this.rows(table),
        body as TestRow,
      );
      return json(result.data, result.status);
    }
    return this.queryTable(path, request, url, body);
  };

  /** Carries every request. A test can send some of them to the test stack. */
  transport: typeof globalThis.fetch = this.fetch;

  private queryTable(
    table: string,
    request: Request,
    url: URL,
    body: unknown,
  ): Response {
    const rows = this.rows(table);
    const now = new Date().toISOString();
    let result: TestRow[];
    if (request.method === "POST") {
      const conflict = (url.searchParams.get("on_conflict") ?? "id").split(",");
      const ignore = request.headers
        .get("prefer")
        ?.includes("ignore-duplicates");
      result = (Array.isArray(body) ? body : [body]).map((row: TestRow) => {
        const existing = rows.find((candidate) =>
          conflict.every(
            (key) => row[key] != null && candidate[key] === row[key],
          ),
        );
        if (existing) return ignore ? existing : Object.assign(existing, row);
        const created =
          table === "content_processing_requests"
            ? newProcessingRequest(row)
            : {
                id: crypto.randomUUID(),
                created_at: now,
                updated_at: now,
                ...row,
              };
        rows.push(created);
        return created;
      });
    } else {
      result = rows.filter((row) =>
        [...url.searchParams].every(
          ([key, filter]) =>
            CONTROL_PARAMETERS.has(key) || matchesParameter(row, key, filter),
        ),
      );
      if (request.method === "PATCH")
        for (const row of result) Object.assign(row, body);
      if (request.method === "DELETE")
        this.tables.set(
          table,
          rows.filter((row) => !result.includes(row)),
        );
      const order = url.searchParams.get("order")?.split(".");
      if (order)
        result = [...result].sort(
          (left, right) =>
            String(left[order[0]]).localeCompare(String(right[order[0]])) *
            (order[1] === "desc" ? -1 : 1),
        );
      result = result.slice(0, Number(url.searchParams.get("limit") ?? 1_000));
    }
    if (request.headers.get("accept") === SINGLE_ROW) {
      if (result.length !== 1)
        return json(
          {
            code: "PGRST116",
            details: `The result contains ${result.length} rows`,
            hint: null,
            message: "Cannot coerce the result to a single JSON object",
          },
          406,
        );
      return json(result[0]);
    }
    return json(result);
  }
}
