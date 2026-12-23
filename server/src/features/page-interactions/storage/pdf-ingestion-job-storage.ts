import type { BackendDatabaseClient } from "../../core/database/database";
import type { PdfIngestionJobInsert, PdfIngestionJobRow } from "./types";

export async function getLatestPdfIngestionSourcePath(
  db: BackendDatabaseClient,
  contentEntityId: string,
  signal?: AbortSignal,
): Promise<string | null> {
  signal?.throwIfAborted();
  const query = db
    .from("pdf_ingestion_jobs")
    .select("source_storage_path")
    .eq("content_entity_id", contentEntityId)
    .order("created_at", { ascending: false })
    .limit(1);
  const { data, error } = await (
    signal ? query.abortSignal(signal) : query
  ).maybeSingle();
  signal?.throwIfAborted();

  if (error) throw error;
  return data?.source_storage_path ?? null;
}

export async function findActivePdfIngestionJobId(
  db: BackendDatabaseClient,
  contentEntityId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from("pdf_ingestion_jobs")
    .select("id")
    .eq("content_entity_id", contentEntityId)
    .in("status", ["pending", "running"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data?.id ?? null;
}

export async function createPdfIngestionJob(
  db: BackendDatabaseClient,
  row: PdfIngestionJobInsert,
): Promise<string> {
  const { data, error } = await db
    .from("pdf_ingestion_jobs")
    .insert(row)
    .select("id")
    .single();

  if (error) throw error;
  if (!data?.id) throw new Error("Failed to create PDF ingestion job");
  return data.id;
}

export async function getPdfIngestionIdentity(
  db: BackendDatabaseClient,
  jobId: string,
): Promise<Pick<
  PdfIngestionJobRow,
  "content_entity_id" | "status" | "error_message" | "options"
> | null> {
  const { data, error } = await db
    .from("pdf_ingestion_jobs")
    .select("content_entity_id, status, error_message, options")
    .eq("id", jobId)
    .maybeSingle();

  if (error) throw error;
  return data;
}
