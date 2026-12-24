-- Background work now starts in the code that causes it. Nothing calls the
-- functions that claimed queued work, and nothing listens to these notices.

-- Chat indexing: the triggers go first, because they write to the queue.
drop trigger chat_thread_indexing_on_message_delete on public.chat_thread_messages;
drop trigger chat_thread_indexing_on_message_insert on public.chat_thread_messages;
drop trigger chat_thread_indexing_on_message_update on public.chat_thread_messages;
drop trigger chat_thread_indexing_on_title_insert on public.content_entities;
drop trigger chat_thread_indexing_on_title_update on public.content_entities;
drop function public.enqueue_chat_thread_indexing_on_message_delete();
drop function public.enqueue_chat_thread_indexing_on_message_insert();
drop function public.enqueue_chat_thread_indexing_on_message_update();
drop function public.enqueue_chat_thread_indexing_on_title_change();
drop function public.enqueue_chat_thread_indexing(uuid);
drop function public.claim_chat_thread_indexing_jobs(integer, interval);
drop function public.finish_chat_thread_indexing_job(uuid, uuid, boolean, text, interval);
-- It held only which chat revision was indexed, no chat content.
drop table public.chat_thread_indexing_queue;

-- Notices that woke the workers.
drop trigger ai_runtime_connection_connected_on_insert on public.ai_runtime_connections;
drop trigger ai_runtime_connection_connected_on_update on public.ai_runtime_connections;
drop function public.notify_ai_runtime_connection_connected();
drop trigger named_entity_indexing_jobs_notify_extraction on public.named_entity_indexing_jobs;
drop trigger named_entity_indexing_jobs_notify_resolution on public.named_entity_indexing_jobs;
drop function public.notify_named_entity_extraction_pending();
drop function public.notify_named_entity_resolution_pending();
drop trigger notify_content_processing_request_change on public.content_processing_requests;
drop function public.notify_content_processing_request_change();
drop trigger trigger_notify_pdf_ingestion_pending on public.pdf_ingestion_jobs;
drop function public.notify_pdf_ingestion_pending();

-- Functions that claimed queued work.
drop function public.claim_auto_tagging_backfill_requests(integer, integer);
drop function public.claim_handoff_preparation_jobs(integer, integer);
drop function public.claim_named_entity_extraction_jobs(integer, interval);
drop function public.claim_named_entity_resolution_job(interval);
drop function public.claim_pdf_embedding_jobs(integer, interval);
drop function public.claim_pdf_ingestion_jobs(integer, interval);
drop function public.claim_user_data_migration_runs(uuid, integer, integer);
drop function public.claim_x_sync_imports(integer, interval);
