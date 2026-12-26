/**
 * Lite reads a unique index with a condition as a rule for all rows, and then
 * gives one related row in place of a list. The same rules with the column of
 * the condition avoid that.
 */
export const LITE_UNIQUE_INDEXES = `
  drop index public.content_search_chunk_anchors_one_primary_idx;
  drop index public.content_search_chunk_anchors_primary_cover_idx;
  create unique index content_search_chunk_anchors_one_primary_idx
    on public.content_search_chunk_anchors (search_chunk_id, role)
    where role = 'primary';
  drop index public.ai_runtime_one_connected_openrouter_per_user;
  create unique index ai_runtime_one_connected_openrouter_per_user
    on public.ai_runtime_connections (user_id, provider)
    where provider = 'openrouter' and status = 'connected';
`;

export const uploadSigning = /^\/storage\/v1(?=\/object\/upload\/sign\/)/;
/** Lite answers `signedUrl` where the storage client reads `url`. */
export async function nameUploadUrl(response: Response): Promise<Response> {
  if (!response.ok) return response;
  const { signedUrl, ...answer } = (await response.json()) as {
    signedUrl: string;
  };
  return Response.json({
    ...answer,
    url: signedUrl.replace(uploadSigning, ""),
  });
}

/** Lite leaves out the code that the storage service gives for a missing file. */
export async function nameMissingObject(response: Response): Promise<Response> {
  const answer = (await response.json()) as { message?: string };
  return Response.json(
    answer.message === "Object not found"
      ? { ...answer, code: "NoSuchKey" }
      : answer,
    { status: response.status },
  );
}

const CHUNK_TEXT = "text:chunk_text";

export const readsChunkText = (url: URL) =>
  url.searchParams.get("select")?.includes(CHUNK_TEXT) ?? false;

/** Lite finds the computed column `chunk_text` only without an alias. */
export function leaveOutChunkTextAlias(url: URL): void {
  const select = url.searchParams.get("select");
  if (select?.includes(CHUNK_TEXT))
    url.searchParams.set("select", select.replace(CHUNK_TEXT, "chunk_text"));
}

/** Gives the text of each row the alias that the request had. */
export async function nameChunkText(response: Response): Promise<Response> {
  if (!response.ok) return response;
  const rows = (await response.json()) as { chunk_text: string }[];
  const { status } = response;
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return Response.json(
    rows.map(({ chunk_text: text, ...row }) => ({ ...row, text })),
    { status, headers },
  );
}
