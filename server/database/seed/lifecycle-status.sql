-- Seed imports still carry legacy metadata.status values. Populate the new
-- column after those imports without rewriting their metadata JSON.
alter table public.content_entities disable trigger zz_content_entities_handle_updated_at;
update public.content_entities
set lifecycle_status = metadata->>'status'
where lifecycle_status is null
  and jsonb_typeof(metadata->'status') = 'string';
alter table public.content_entities enable trigger zz_content_entities_handle_updated_at;
