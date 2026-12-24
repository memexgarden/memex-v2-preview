-- With idle sleep on, core checks once at its start for work that a stopped
-- process left. Its database login could not read these columns, so a check
-- failed and core woke the workers at each start.
grant select (source) on table public.content_processing_requests to memex_core_pg;

-- Core sees only the type and the time of the last change, and only of chats.
grant select (type, updated_at) on table public.content_entities to memex_core_pg;

create policy memex_core_pg_reads_chats on public.content_entities
    for select to memex_core_pg
    using (type = 'chatThread'::public.content_entity_type);
