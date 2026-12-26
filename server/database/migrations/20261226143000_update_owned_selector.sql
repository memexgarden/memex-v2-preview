-- A retried move and an edit can arrive from different devices. Lock the
-- owned highlight before either operation reads or changes its page links.
create function public.update_owned_selector(
    p_selector_id uuid,
    p_metadata jsonb,
    p_move boolean,
    p_target_id uuid default null
) returns void
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
    selector_kind text;
    link_kind text;
begin
    select metadata ->> 'selector_type' into selector_kind
    from public.content_entities
    where id = p_selector_id and type = 'selector'
      and user_id = memex.request_user_id()
    for no key update;
    if not found then
        raise exception 'Highlight is not accessible' using errcode = '42501';
    end if;

    if jsonb_typeof(p_metadata) is distinct from 'object'
       or p_move is null or (not p_move and p_target_id is not null)
       or p_metadata ?| array['selector_type', 'target_id'] then
        raise exception 'Invalid highlight edit' using errcode = '22023';
    end if;

    -- The relationship policy exposes all outgoing links only while the
    -- source is in this library. Otherwise a filtered delete can miss a page.
    if p_move then
        perform 1 from public.user_content_entities
        where user_id = memex.request_user_id() and content_id = p_selector_id
        for share;
        if not found then
            raise exception 'Highlight is not in the library' using errcode = '42501';
        end if;
    end if;

    -- A move changes the highlight too, so readers of updated_at must see it.
    if p_move or p_metadata <> '{}'::jsonb then
        perform public.memex_write_content_entity_metadata(
            p_selector_id, '{}'::jsonb, p_metadata,
            array(select jsonb_object_keys(p_metadata)), now()
        );
    end if;

    if not p_move then
        return;
    end if;

    -- A stored chunk of a page has the type 'chunks', and a later save of the
    -- chunk replaces only that type. The save of a note gives its highlights the
    -- type 'selector', and the library reads only that type or no type.
    link_kind := case
        when selector_kind in ('transcript_chunk', 'text_chunk') then 'chunks'
        when selector_kind in ('title', 'summary', 'image_description')
            and not exists (
                select 1 from public.content_entities_relationships
                where source_id = p_selector_id and relationship_type = 'selector'
            ) then 'chunks'
        -- A note can have a description, so one without a link counts as such.
        when selector_kind = 'description'
            and exists (
                select 1 from public.content_entities_relationships
                where source_id = p_selector_id and relationship_type = 'chunks'
            )
            and not exists (
                select 1 from public.content_entities_relationships
                where source_id = p_selector_id
                  and (relationship_type is null or relationship_type = 'selector')
            ) then 'chunks'
        else 'selector'
    end;
    if p_target_id is not null then
        perform public.memex_replace_content_relationship_target(
            p_selector_id, p_target_id, link_kind
        );
    end if;
    -- Older page links have no type, and a highlight can have a link of each
    -- type. The replacement removes only links of its own type.
    delete from public.content_entities_relationships
    where source_id = p_selector_id
      and (relationship_type is null or relationship_type in ('selector', 'chunks'))
      and (
          p_target_id is null
          or relationship_type is distinct from
              link_kind::public.content_entity_relationship_type
      );
end;
$$;

revoke all on function public.update_owned_selector(uuid, jsonb, boolean, uuid)
    from public, anon, service_role;
grant execute on function public.update_owned_selector(uuid, jsonb, boolean, uuid)
    to authenticated;
