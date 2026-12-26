-- Look up notes from the visible cards, not from all notes of a person.
-- The results, access rules and grants stay the same.

create or replace function public.get_search_result_note_presence(p_result_content_entity_ids uuid[], p_user_id uuid DEFAULT memex.request_user_id()) RETURNS TABLE(result_content_entity_id uuid, own_has_annotations boolean, own_has_references boolean, own_has_replies boolean, others_have_annotations boolean, others_have_references boolean, others_have_replies boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
    with requester as (
        select p_user_id as user_id
        where coalesce(memex.request_role(), '') not in ('anon', 'authenticated')
           or p_user_id = memex.request_user_id()
    ),
    requested_roots as (
        select distinct
            root.id,
            root.external_id,
            root.user_id,
            root.type,
            root.metadata
        from public.content_entities root
        where root.id = any(coalesce(p_result_content_entity_ids, '{}'::uuid[]))
          and root.type <> 'selector'
    ),
    root_candidates as (
        select distinct
            requested_root.id as requested_root_id,
            candidate.id,
            candidate.user_id,
            candidate.external_id
        from requested_roots requested_root
        join public.content_entities candidate
          on candidate.type <> 'selector'
         and (
              candidate.id = requested_root.id
              or (
                  requested_root.type <> 'annotation'
                  and requested_root.external_id is not null
                  and candidate.external_id = requested_root.external_id
              )
         )
    ),
    accessible_shared_resources as (
        select shared_resource.*
        from requester
        join public.shared_resources shared_resource
          on shared_resource.owner_user_id = requester.user_id
          or exists (
                select 1
                from public.shared_resource_grants requester_grant
                where requester_grant.shared_resource_id = shared_resource.id
                  and requester_grant.grantee_user_id = requester.user_id
                  and requester_grant.revoked_at is null
          )
    ),
    scoped_shared_resources as (
        select distinct shared_resource.*
        from accessible_shared_resources shared_resource
        left join public.content_entities resource_entity
          on resource_entity.id = shared_resource.resource_id
        where shared_resource.resource_type::text = 'view'
           or (
                shared_resource.resource_type::text = 'library_entry'
                and exists (
                    select 1
                    from root_candidates root
                    where shared_resource.external_id = root.external_id
                       or (
                            resource_entity.type <> 'selector'
                            and resource_entity.external_id = root.external_id
                       )
                       or shared_resource.resource_id = root.id
                )
           )
    ),
    visible_authors as (
        select shared_resource.owner_user_id as user_id
        from requester
        join scoped_shared_resources shared_resource
          on shared_resource.owner_user_id <> requester.user_id
        union
        select writer_grant.grantee_user_id
        from requester
        join scoped_shared_resources shared_resource on true
        join public.shared_resource_grants writer_grant
          on writer_grant.shared_resource_id = shared_resource.id
        where writer_grant.role::text = 'writer'
          and writer_grant.revoked_at is null
          and writer_grant.grantee_user_id <> requester.user_id
    ),
    -- Each "offset 0" is needed. It makes the lookup go from the card to its
    -- notes. Without it the planner may start from all notes of a person,
    -- because it expects the same small number of notes for everyone. The list
    -- is read once: a check that stops at the first note reads more, because a
    -- "no" needs all notes of the card for each of the six values.
    card_notes as (
        select
            root.id as card_id,
            root.id as note_id,
            root.user_id = requester.user_id as is_own
        from requester
        join requested_roots root on root.type = 'annotation'
        where root.user_id = requester.user_id
           or (
                root.user_id in (select user_id from visible_authors)
                and coalesce(root.metadata->>'private', 'false') <> 'true'
           )

        union all

        select
            root.requested_root_id as card_id,
            note.id as note_id,
            note.user_id = requester.user_id as is_own
        from requester
        cross join root_candidates root
        cross join lateral (
            select relationship.source_id
            from public.content_entities_relationships relationship
            where relationship.target_id = root.id
              and (
                  relationship.relationship_type = 'reference'
                  or relationship.relationship_type is null
              )
            offset 0
        ) link
        cross join lateral (
            select annotation.id, annotation.user_id, annotation.metadata
            from public.content_entities annotation
            where annotation.id = link.source_id
              and annotation.type = 'annotation'
            offset 0
        ) note
        where (root.user_id is null or note.user_id = root.user_id)
          and (
              note.user_id = requester.user_id
              or (
                  note.user_id in (select user_id from visible_authors)
                  and coalesce(note.metadata->>'private', 'false') <> 'true'
              )
          )
    ),
    card_replies as (
        select note.card_id, reply.user_id, reply.metadata
        from card_notes note
        cross join lateral (
            select relationship.source_id
            from public.content_entities_relationships relationship
            where relationship.target_id = note.note_id
              and relationship.relationship_type = 'reply'
            offset 0
        ) link
        cross join lateral (
            select annotation.user_id, annotation.metadata
            from public.content_entities annotation
            where annotation.id = link.source_id
              and annotation.type = 'annotation'
            offset 0
        ) reply
    )
    select
        card.id as result_content_entity_id,
        card.type <> 'annotation' and exists (
            select 1
            from card_notes note
            where note.card_id = card.id
              and note.is_own
        ) as own_has_annotations,
        exists (
            select 1
            from card_notes note
            cross join lateral (
                select 1
                from public.content_entities_relationships relationship
                where relationship.source_id = note.note_id
                  and (
                      relationship.relationship_type = 'reference'
                      or relationship.relationship_type is null
                  )
                limit 1
            ) reference
            where note.card_id = card.id
              and note.is_own
        ) as own_has_references,
        exists (
            select 1
            from card_replies reply
            where reply.card_id = card.id
              and reply.user_id = (select user_id from requester)
        ) as own_has_replies,
        card.type <> 'annotation' and exists (
            select 1
            from card_notes note
            where note.card_id = card.id
              and not note.is_own
        ) as others_have_annotations,
        exists (
            select 1
            from card_notes note
            cross join lateral (
                select 1
                from public.content_entities_relationships relationship
                where relationship.source_id = note.note_id
                  and (
                      relationship.relationship_type = 'reference'
                      or relationship.relationship_type is null
                  )
                limit 1
            ) reference
            where note.card_id = card.id
              and not note.is_own
        ) as others_have_references,
        exists (
            select 1
            from card_replies reply
            where reply.card_id = card.id
              and reply.user_id is distinct from (select user_id from requester)
              and coalesce(reply.metadata->>'private', 'false') <> 'true'
        ) as others_have_replies
    from requested_roots card
    where (select user_id from requester) is not null
    order by array_position(p_result_content_entity_ids, card.id);
$$;

create or replace function public.memex_library_browse_references(p_user_id uuid, p_page_ids uuid[], p_include_notes jsonb) RETURNS TABLE(result_id uuid, reference_relationships jsonb, referenced_entity_payloads jsonb)
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
    with roots as materialized (
        select ce.id, ce.type, ce.metadata from public.content_entities ce where ce.id = any(p_page_ids)
    ), links as materialized (
        select root.id as owner_id, ids.target_id
        from roots root cross join lateral public.memex_browse_reference_ids(root.id, root.type::text, root.metadata) ids
        where ids.target_id is not null
    ), selector_links as materialized (
        select distinct on (s.id) s.id, r.target_id
        from public.content_entities s
        join public.content_entities_relationships r on r.source_id = s.id
        where s.type = 'selector' and s.id in (select target_id from links)
          and (r.relationship_type = 'selector' or r.relationship_type is null)
        order by s.id, r.created_at, r.target_id
    ), targets as materialized (
        select ce.* from public.content_entities ce
        where ce.id in (select target_id from links union select target_id from selector_links)
          and not (ce.type = 'selector' and ce.metadata->>'selector_type' = 'text_chunk')
          and (ce.id = any(p_page_ids) or ce.user_id = p_user_id
               or ((ce.user_id is null or ce.type in ('twitter','linkedin')) and ce.type <> 'selector'
                   and coalesce(ce.metadata->>'private','false') <> 'true'
                   and coalesce(ce.metadata->>'public_web_scope','') <> 'user-scoped-web')
               or exists (select 1 from public.user_content_entities saved where saved.user_id = p_user_id and saved.content_id = ce.id)
               or (ce.type = 'selector' and exists (
                   select 1 from public.content_entities_relationships r
                   join public.user_content_entities saved on saved.content_id = r.target_id and saved.user_id = p_user_id
                   where r.source_id = ce.id and (r.relationship_type = 'selector' or r.relationship_type is null)
               )))
    ), target_cards as materialized (
        select t.id, public.memex_compose_recent_content_entity_payload(
            t.id,t.id,t.type::text,coalesce(t.user_id,p_user_id),t.external_id,t.created_at,t.updated_at,
            t.metadata,'{}'::uuid[]) as card from targets t
    ), direct as (
        select l.owner_id, jsonb_agg(jsonb_build_object('sourceId', l.owner_id, 'targetId', t.id,
                   'relationshipType', 'reference') order by rel.created_at, t.id) as relationships,
               jsonb_agg(t.card || case when parent.id is not null then
                   jsonb_build_object('target_id',parent.id,'target_entity',parent.card)
                   else '{}'::jsonb end order by rel.created_at, t.id) as entities
        from links l join target_cards t on t.id = l.target_id
        left join public.content_entities_relationships rel on rel.source_id = l.owner_id
            and rel.target_id = t.id and rel.relationship_type = 'reference'
        left join selector_links selector on selector.id = t.id
        left join target_cards parent on parent.id = selector.target_id
        group by l.owner_id
    )
    select root.id,
           coalesce(d.relationships,'[]') || coalesce(notes.reference_relationships,'[]'),
           coalesce(d.entities,'[]') || coalesce(notes.referenced_entity_payloads,'[]')
    from roots root left join direct d on d.owner_id = root.id
    left join lateral (
        -- "offset 0" makes this test run first, so that no note is read for a
        -- request without notes.
        select n.*
        from (
            select p_include_notes as include_notes
            where p_include_notes = 'true'::jsonb or p_include_notes @> '{"personal":true}'::jsonb
                  or p_include_notes @> '{"social":true}'::jsonb
            offset 0
        ) requested
        cross join lateral public.memex_search_result_note_references(
            p_user_id, root.id, requested.include_notes
        ) n
    ) notes on true;
$$;
