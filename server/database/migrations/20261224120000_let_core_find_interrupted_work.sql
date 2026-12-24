-- With idle sleep on, core checks once at its start for work that a stopped
-- process left. Its database login could not read this column, so a check
-- failed and core woke the workers at each start.
grant select (source) on table public.content_processing_requests to memex_core_pg;

-- Core needs only the time of the last chat change. A policy on the table would
-- open whole chats, because core's login inherits table rights of other roles.
create function memex.last_chat_change_at() returns timestamp with time zone
    language sql stable security definer
    set search_path to ''
    as $$
    select max(updated_at)
    from public.content_entities
    where type = 'chatThread'::public.content_entity_type;
$$;

revoke all on function memex.last_chat_change_at() from public;
grant execute on function memex.last_chat_change_at() to memex_core_pg;
