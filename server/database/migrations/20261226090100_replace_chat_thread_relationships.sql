-- A rejected target must leave the previous set of links intact. Run the
-- replacement under the same source policies and target checks as direct writes.
create function public.replace_chat_thread_relationships(
    p_thread_id uuid,
    p_reference_ids uuid[],
    p_selector_id uuid default null
) returns void
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
    caller_id uuid := memex.request_user_id();
begin
    -- Serialize saves to this chat, including intentional empty replacements.
    perform 1 from public.content_entities
    where id = p_thread_id and type = 'chatThread' and user_id = caller_id
    for no key update;
    if not found then
        raise exception 'Chat is not accessible' using errcode = '42501';
    end if;
    if p_reference_ids is null or array_ndims(p_reference_ids) > 1
       or array_position(p_reference_ids, null) is not null then
        raise exception 'Expected a list of reference IDs' using errcode = '22023';
    end if;

    if p_selector_id is not null then
        perform 1 from public.content_entities
        where id = p_selector_id and type = 'selector' and user_id = caller_id
          and metadata->>'selector_type' = 'summary'
        for no key update;
        if not found or cardinality(p_reference_ids) <> 1 then
            raise exception 'Invalid chat summary selector' using errcode = '42501';
        end if;
    end if;

    delete from public.content_entities_relationships
    where source_id = p_thread_id and relationship_type in ('reference', 'selector');

    insert into public.content_entities_relationships (source_id, target_id, relationship_type)
    select p_thread_id, ref.id, 'reference' from unnest(p_reference_ids) ref(id)
    on conflict (source_id, target_id, relationship_type) do nothing;

    if p_selector_id is not null then
        -- Another chat can use the same summary. Keep its other links.
        insert into public.content_entities_relationships (source_id, target_id, relationship_type)
        values (p_thread_id, p_selector_id, 'selector'),
               (p_selector_id, p_reference_ids[array_lower(p_reference_ids, 1)], 'chunks')
        on conflict (source_id, target_id, relationship_type) do nothing;
    end if;
end;
$$;

revoke all on function public.replace_chat_thread_relationships(uuid, uuid[], uuid)
    from public, anon, service_role;
grant execute on function public.replace_chat_thread_relationships(uuid, uuid[], uuid)
    to authenticated;
