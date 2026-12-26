-- The same page rule for search results and for the references of a chat.
-- See 20261226143100_read_the_page_of_a_moved_highlight.sql.

create or replace function public.get_content_entities_search_hydration(p_user_id uuid, p_entity_ids uuid[] DEFAULT '{}'::uuid[], p_content_types text[] DEFAULT '{}'::text[], p_include_selectors boolean DEFAULT false) RETURNS TABLE(payload jsonb)
    LANGUAGE sql STABLE
    AS $$
    -- Match get_content_entities for both library ID shapes and unfiled selectors.
    with visible as (
        select ul.content_id, ul.user_id as library_user_id, ul.created_at, ul.backlink_count
        from public.user_content_entities ul
        where ul.user_id = p_user_id
          and (array_length(p_entity_ids, 1) is null
               or ul.id = any(p_entity_ids) or ul.content_id = any(p_entity_ids))
        union all
        select ce.id, null::uuid, ce.created_at, 0
        from public.content_entities ce
        where p_include_selectors and ce.type = 'selector'
          and ce.id = any(p_entity_ids)
          and (ce.user_id = p_user_id or exists (
              select 1 from public.content_entities_relationships rel
              join public.user_content_entities ul on ul.content_id = rel.target_id
              where rel.source_id = ce.id and ul.user_id = p_user_id
          ))
          and not exists (
              select 1 from public.user_content_entities ul
              where ul.user_id = p_user_id and ul.content_id = ce.id
          )
    )
    select public.memex_trim_search_result_metadata(
               ce.type::text,
               coalesce(ce.metadata, '{}'::jsonb) - array[
                   'content_id', 'userLibraryId', 'reference_content_ids', 'messages',
                   'article_body', 'comments', 'computed', 'full_text', 'html',
                   'image_analysis', 'transcript', 'takes', 'agent_state',
                   'feed_discovery', 'source_catalog_provenance'
               ]
           )
           -- Some cards show description even when the entity also has text.
           || case when ce.metadata ? 'description'
                   then jsonb_build_object('description', ce.metadata->'description')
                   else '{}'::jsonb end
           -- TikTok can infer a legacy video from its top-level transcript.
           || case when ce.type = 'tiktok' and ce.metadata ? 'transcript'
                        and nullif(btrim(ce.metadata->>'videoUrl'), '') is null
                   then jsonb_build_object('transcript', ce.metadata->'transcript')
                   else '{}'::jsonb end
           -- Some legacy media entries survive normalization only because of a
           -- description, transcript, or summary. Keep their original array
           -- so that stripping these inputs cannot shift matched-media indices.
           || case when ce.type in ('twitter', 'reddit', 'tiktok')
                    and jsonb_typeof(ce.metadata->'media') = 'array' then
               case when exists (
                   select 1 from jsonb_array_elements(ce.metadata->'media') m(value)
                   where (m.value->>'type' = 'image'
                          and m.value ? 'description'
                          and nullif(btrim(m.value->>'original_url'), '') is null
                          and nullif(btrim(m.value->>'asset_id'), '') is null)
                      or (ce.type = 'tiktok' and m.value->>'type' = 'video'
                          and m.value ?| array['transcript', 'transcript_ref', 'summary']
                          and nullif(btrim(m.value->>'original_url'), '') is null
                          and nullif(btrim(m.value->>'videoUrl'), '') is null)
               ) then jsonb_build_object('media', ce.metadata->'media')
                 else '{}'::jsonb end
               else '{}'::jsonb end
           || case when jsonb_typeof(ce.metadata->'takes') = 'array' then
               jsonb_build_object('takes', coalesce((
                   select jsonb_agg(case when jsonb_typeof(t.value) = 'object'
                                         then t.value - 'transcript' else t.value end
                                    order by t.ordinality)
                   from jsonb_array_elements(ce.metadata->'takes') with ordinality t
               ), '[]'::jsonb))
               when ce.metadata ? 'takes' then jsonb_build_object('takes', ce.metadata->'takes')
               else '{}'::jsonb end
           || jsonb_build_object(
               'id', ce.id, 'type', ce.type, 'external_id', ce.external_id,
               'user_id', case when ce.type = 'annotation' then ce.user_id
                               else coalesce(v.library_user_id, ce.user_id) end,
               'created_at', (extract(epoch from coalesce(v.created_at, ce.created_at)) * 1000)::bigint,
               'updated_at', (extract(epoch from ce.updated_at) * 1000)::bigint,
               'status', ce.lifecycle_status,
               'tag_ids', coalesce((
                   select array_agg(rel.tag_id order by rel.tag_id)
                   from public.user_content_entity_tags rel
                   where rel.user_id = p_user_id and rel.content_entity_id = ce.id
                     and (rel.confidence is null or rel.confidence >= 3)
               ), '{}'::uuid[]),
               'tag_ratings', coalesce((
                   select jsonb_object_agg(r.tag_id::text, r.rating)
                   from (
                       select rel.tag_id, case when bool_or(rel.confidence is null)
                                               then null else max(rel.confidence) end as rating
                       from public.user_content_entity_tags rel
                       where rel.user_id = p_user_id and rel.content_entity_id = ce.id
                       group by rel.tag_id
                   ) r
               ), '{}'::jsonb)
           )
           || case when ce.type = 'chatThread' then
               jsonb_build_object('reference_content_ids', coalesce((
                   select array_agg(rel.target_id order by rel.created_at)
                   from public.content_entities_relationships rel
                   join public.content_entities target on target.id = rel.target_id
                   where rel.source_id = ce.id
                     and (target.type != 'selector' or target.user_id is not null)
               ), '{}'::uuid[]))
           when ce.type = 'selector' then coalesce((
               select jsonb_build_object(
                   'target_id', rel.target_id,
                   'target_entity', public.memex_build_lightweight_content_entity_payload(
                       p_user_id, rel.target_id
                   )
               )
               from public.content_entities_relationships rel
               where rel.source_id = ce.id
                 and (rel.relationship_type is null
                      or rel.relationship_type in ('selector', 'chunks'))
               order by rel.created_at asc limit 1
           ), '{}'::jsonb)
           else '{}'::jsonb end || case when v.backlink_count > 0 then jsonb_build_object('backlink_count', v.backlink_count)
            else '{}'::jsonb end as payload
    from visible v
    join public.content_entities ce on ce.id = v.content_id
    where (p_include_selectors or ce.type != 'selector')
      and (array_length(p_content_types, 1) is null or ce.type::text = any(p_content_types))
    order by v.created_at desc;
$$;

create or replace function public.get_accessible_chat_thread_with_references(p_thread_id uuid) RETURNS TABLE(payload jsonb)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
    with requester as (
        select
            memex.request_user_id() as user_id
    ),
    accessible_thread as (
        select
            thread_entity.id as content_id,
            requester.user_id as requester_user_id,
            owner_library.id as library_id,
            thread_entity.created_at as sort_created_at
        from requester
        join public.content_entities thread_entity
          on thread_entity.id = p_thread_id
         and thread_entity.type = 'chatThread'
        left join public.user_content_entities owner_library
          on owner_library.content_id = thread_entity.id
         and owner_library.user_id = requester.user_id
        where requester.user_id is not null
          and (
              thread_entity.user_id = requester.user_id
              or owner_library.id is not null
              -- Pre-made onboarding/landing demo threads belong to the read-only demo account,
              -- whose data is already public through create-landing-demo-session.
              or exists (
                  select 1
                  from private.read_only_auth_users read_only_owner
                  where read_only_owner.user_id = thread_entity.user_id
              )
              or exists (
                  select 1
                  from public.shared_resources shared_resource
                  join public.shared_resource_grants grant_row
                    on grant_row.shared_resource_id = shared_resource.id
                   and grant_row.grantee_user_id = requester.user_id
                   and grant_row.revoked_at is null
                  where shared_resource.resource_type = 'library_entry'
                    and shared_resource.resource_id = thread_entity.id
              )
          )
        order by owner_library.created_at asc nulls last
        limit 1
    ),
    reference_rows as (
        select
            relationship.target_id as content_id,
            null::uuid as library_id,
            target_entity.created_at as sort_created_at,
            relationship.created_at as relationship_created_at
        from accessible_thread
        join public.content_entities_relationships relationship
          on relationship.source_id = accessible_thread.content_id
        join public.content_entities target_entity
          on target_entity.id = relationship.target_id
        where relationship.relationship_type =
            'reference'::public.content_entity_relationship_type
          and not (
              target_entity.type = 'selector'
              and target_entity.user_id is not null
              and target_entity.metadata->>'selector_type' = 'summary'
          )
    ),
    reference_ids as (
        select coalesce(
            jsonb_agg(to_jsonb(reference_rows.content_id) order by reference_rows.relationship_created_at),
            '[]'::jsonb
        ) as ids
        from reference_rows
    ),
    all_rows as (
        select
            accessible_thread.requester_user_id,
            accessible_thread.content_id,
            accessible_thread.library_id,
            accessible_thread.sort_created_at,
            null::timestamptz as relationship_created_at,
            0 as sort_order
        from accessible_thread

        union all

        select
            accessible_thread.requester_user_id,
            reference_rows.content_id,
            reference_rows.library_id,
            reference_rows.sort_created_at,
            reference_rows.relationship_created_at,
            1 as sort_order
        from accessible_thread
        join reference_rows on true
    ),
    all_rows_with_entities as (
        select
            all_rows.requester_user_id,
            all_rows.content_id,
            all_rows.library_id,
            all_rows.sort_created_at,
            all_rows.relationship_created_at,
            all_rows.sort_order,
            row_entity.type as content_type,
            selector_target.target_id as selector_target_id
        from all_rows
        join public.content_entities row_entity
          on row_entity.id = all_rows.content_id
        left join lateral (
            select relationship.target_id
            from public.content_entities_relationships relationship
            where relationship.source_id = all_rows.content_id
              and (relationship.relationship_type is null
                   or relationship.relationship_type in ('selector', 'chunks'))
            order by relationship.created_at asc
            limit 1
        ) selector_target on row_entity.type = 'selector'
    ),
    returned_content_ids as (
        select array_agg(all_rows_with_entities.content_id::text) as ids
        from all_rows_with_entities
    ),
    payload_rows as (
        select
            all_rows_with_entities.sort_order,
            all_rows_with_entities.relationship_created_at,
            all_rows_with_entities.sort_created_at,
            case
                when all_rows_with_entities.content_type = 'selector'
                 and all_rows_with_entities.selector_target_id is not null
                 and all_rows_with_entities.selector_target_id::text = any(returned_content_ids.ids)
                    then (
                        select
                            (coalesce(selector_entity.metadata, '{}'::jsonb) - 'content_id' - 'userLibraryId')
                            || jsonb_build_object(
                                'id', selector_entity.id,
                                'type', selector_entity.type,
                                'user_id', case
                                    when selector_entity.type = 'annotation' then selector_entity.user_id
                                    else coalesce(selector_library.user_id, selector_entity.user_id)
                                end,
                                'external_id', selector_entity.external_id,
                                'created_at', (
                                    extract(epoch from coalesce(selector_library.created_at, selector_entity.created_at)) * 1000
                                )::bigint,
                                'updated_at', (extract(epoch from selector_entity.updated_at) * 1000)::bigint,
                                'tag_ids', coalesce((
                                    select array_agg(tag_rel.tag_id order by tag_rel.tag_id)
                                    from public.user_content_entity_tags tag_rel
                                    where tag_rel.user_id = all_rows_with_entities.requester_user_id
                                      and tag_rel.content_entity_id = selector_entity.id
                                ), '{}'::uuid[]),
                                'target_id', all_rows_with_entities.selector_target_id
                            )
                        from public.content_entities selector_entity
                        left join lateral (
                            select user_library.*
                            from public.user_content_entities user_library
                            where (
                                all_rows_with_entities.library_id is not null
                                and user_library.id = all_rows_with_entities.library_id
                            )
                               or (
                                   all_rows_with_entities.library_id is null
                                   and user_library.user_id = all_rows_with_entities.requester_user_id
                                   and user_library.content_id = all_rows_with_entities.content_id
                               )
                            order by user_library.created_at asc
                            limit 1
                        ) selector_library on true
                        where selector_entity.id = all_rows_with_entities.content_id
                    )
                when all_rows_with_entities.sort_order = 0 then
                    jsonb_set(
                        public.memex_build_content_entity_payload(
                            all_rows_with_entities.requester_user_id,
                            all_rows_with_entities.content_id,
                            all_rows_with_entities.library_id
                        ),
                        '{reference_content_ids}',
                        reference_ids.ids,
                        true
                    )
                else
                    public.memex_build_content_entity_payload(
                        all_rows_with_entities.requester_user_id,
                        all_rows_with_entities.content_id,
                        all_rows_with_entities.library_id
                    )
            end as payload
        from all_rows_with_entities
        cross join reference_ids
        cross join returned_content_ids
    )
    select
        payload_rows.payload
    from payload_rows
    order by payload_rows.sort_order asc,
             payload_rows.relationship_created_at asc nulls first,
             payload_rows.sort_created_at asc;
$$;
