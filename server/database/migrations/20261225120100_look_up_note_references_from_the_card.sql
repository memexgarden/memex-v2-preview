-- The same change for the notes that a card shows with their linked content.
-- It has its own file only because of the size limit for files.

create or replace function public.memex_search_result_note_references(p_user_id uuid, p_result_content_entity_id uuid, p_include_notes jsonb DEFAULT '{}'::jsonb) RETURNS TABLE(reference_relationships jsonb, referenced_entity_payloads jsonb)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
    with include_flags as (
        select
            case
                when jsonb_typeof(coalesce(p_include_notes, '{}'::jsonb)) = 'boolean'
                    then coalesce((p_include_notes #>> '{}')::boolean, false)
                when jsonb_typeof(coalesce(p_include_notes, '{}'::jsonb)) = 'object'
                    then coalesce((p_include_notes->>'personal')::boolean, false)
                else false
            end as include_personal,
            case
                when jsonb_typeof(coalesce(p_include_notes, '{}'::jsonb)) = 'object'
                    then coalesce((p_include_notes->>'social')::boolean, false)
                else false
            end as include_social,
            case
                when jsonb_typeof(coalesce(p_include_notes, '{}'::jsonb)) = 'object'
                    then coalesce((p_include_notes->>'excludePrivate')::boolean, false)
                else false
            end as exclude_private
    ),
    requested_roots as (
        select distinct
            root.id,
            root.external_id,
            root.user_id,
            root.type,
            root.metadata
        from public.content_entities root
        where root.id = p_result_content_entity_id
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
    -- Each "offset 0" is needed. It makes the lookup go from the card to its
    -- notes, and from those to their replies and links. Without it the planner
    -- may start from all notes of a person.
    card_notes as (
        select note.*
        from root_candidates root
        join requested_roots requested_root
          on requested_root.id = root.requested_root_id
         and requested_root.type <> 'annotation'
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
            select
                annotation.id,
                annotation.user_id,
                annotation.external_id,
                annotation.created_at,
                annotation.updated_at,
                annotation.metadata
            from public.content_entities annotation
            where annotation.id = link.source_id
              and annotation.type = 'annotation'
            offset 0
        ) note
    ),
    readable_shared_resources as (
        select distinct
            shared_resource.id,
            shared_resource.owner_user_id,
            shared_resource.resource_type,
            shared_resource.resource_id,
            shared_resource.external_id,
            shared_resource.view_id,
            shared_resource.created_at,
            requester_grant.created_at as requester_grant_created_at
        from include_flags flags
        join public.shared_resources shared_resource on flags.include_social
        join public.shared_resource_grants requester_grant
          on requester_grant.shared_resource_id = shared_resource.id
         and requester_grant.grantee_user_id = p_user_id
         and requester_grant.revoked_at is null
         and requester_grant.role::text in ('viewer', 'writer')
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
    shared_resource_writers as (
        select
            readable_shared_resources.id as shared_resource_id,
            readable_shared_resources.owner_user_id as user_id,
            readable_shared_resources.created_at as shared_resource_created_at,
            readable_shared_resources.requester_grant_created_at
        from readable_shared_resources

        union

        select
            readable_shared_resources.id as shared_resource_id,
            writer_grant.grantee_user_id as user_id,
            readable_shared_resources.created_at as shared_resource_created_at,
            readable_shared_resources.requester_grant_created_at
        from readable_shared_resources
        join public.shared_resource_grants writer_grant
          on writer_grant.shared_resource_id = readable_shared_resources.id
         and writer_grant.revoked_at is null
         and writer_grant.role::text = 'writer'
    ),
    personal_annotations as (
        select distinct
            annotation.id,
            annotation.user_id,
            annotation.external_id,
            annotation.created_at,
            annotation.updated_at,
            annotation.metadata,
            null::uuid as shared_resource_id,
            null::timestamptz as shared_resource_created_at,
            0 as scope_order
        from include_flags flags
        join card_notes annotation on flags.include_personal
        where annotation.user_id = p_user_id
          and not (
              flags.exclude_private
              and coalesce(annotation.metadata->>'private', 'false') = 'true'
          )
    ),
    social_annotations as (
        select distinct
            annotation.id,
            annotation.user_id,
            annotation.external_id,
            annotation.created_at,
            annotation.updated_at,
            annotation.metadata,
            writer.shared_resource_id,
            writer.shared_resource_created_at,
            1 as scope_order
        from include_flags flags
        join card_notes annotation on flags.include_social
        join shared_resource_writers writer
          on writer.user_id = annotation.user_id
        where annotation.user_id <> p_user_id
          and coalesce(annotation.metadata->>'private', 'false') <> 'true'
    ),
    included_annotations as (
        select distinct on (annotation.id)
            annotation.*
        from (
            select * from personal_annotations
            union all
            select * from social_annotations
        ) annotation
        order by
            annotation.id,
            annotation.scope_order,
            annotation.shared_resource_created_at nulls first,
            annotation.shared_resource_id nulls first,
            annotation.created_at
    ),
    visible_replies as (
        select distinct on (reply.id, annotation.id)
            reply.id,
            reply.user_id,
            reply.external_id,
            reply.created_at,
            reply.updated_at,
            reply.metadata,
            annotation.id as parent_annotation_id,
            annotation.scope_order,
            annotation.shared_resource_created_at,
            annotation.shared_resource_id
        from included_annotations annotation
        cross join lateral (
            select relationship.source_id
            from public.content_entities_relationships relationship
            where relationship.target_id = annotation.id
              and relationship.relationship_type = 'reply'
            offset 0
        ) link
        cross join lateral (
            select
                reply_entity.id,
                reply_entity.user_id,
                reply_entity.external_id,
                reply_entity.created_at,
                reply_entity.updated_at,
                reply_entity.metadata
            from public.content_entities reply_entity
            where reply_entity.id = link.source_id
              and reply_entity.type = 'annotation'
            offset 0
        ) reply
        where (
                reply.user_id = p_user_id
                and not (
                    (select flags.exclude_private from include_flags flags)
                    and coalesce(reply.metadata->>'private', 'false') = 'true'
                )
           )
           or (
                reply.user_id <> p_user_id
                and coalesce(reply.metadata->>'private', 'false') <> 'true'
                and exists (
                    select 1
                    from shared_resource_writers writer
                    where writer.user_id = reply.user_id
                      and (
                          annotation.shared_resource_id is null
                          or writer.shared_resource_id = annotation.shared_resource_id
                      )
                )
           )
        order by reply.id, annotation.id, reply.created_at
    ),
    annotation_reference_relationships as (
        select distinct on (relationship.source_id, relationship.target_id, relationship.relationship_type)
            relationship.source_id,
            relationship.target_id,
            relationship.relationship_type::text as relationship_type,
            annotation.scope_order,
            annotation.shared_resource_created_at,
            annotation.shared_resource_id,
            annotation.created_at as owner_created_at,
            relationship.created_at as relationship_created_at,
            1 as relationship_order
        from included_annotations annotation
        cross join lateral (
            select link.source_id, link.target_id, link.relationship_type, link.created_at
            from public.content_entities_relationships link
            where link.source_id = annotation.id
              and (link.relationship_type = 'reference' or link.relationship_type is null)
            offset 0
        ) relationship
        where not (
            (select flags.exclude_private from include_flags flags)
            and exists (
                select 1
                from public.content_entities reference_target
                where reference_target.id = relationship.target_id
                  and reference_target.type = 'annotation'
                  and coalesce(reference_target.metadata->>'private', 'false') = 'true'
            )
        )
        order by relationship.source_id, relationship.target_id, relationship.relationship_type, relationship.created_at
    ),
    reply_relationships as (
        select distinct on (reply.id, reply.parent_annotation_id)
            reply.id as source_id,
            reply.parent_annotation_id as target_id,
            'reply'::text as relationship_type,
            reply.scope_order,
            reply.shared_resource_created_at,
            reply.shared_resource_id,
            reply.created_at as owner_created_at,
            reply.created_at as relationship_created_at,
            2 as relationship_order
        from visible_replies reply
        order by reply.id, reply.parent_annotation_id, reply.created_at
    ),
    reply_reference_relationships as (
        select distinct on (relationship.source_id, relationship.target_id, relationship.relationship_type)
            relationship.source_id,
            relationship.target_id,
            relationship.relationship_type::text as relationship_type,
            reply.scope_order,
            reply.shared_resource_created_at,
            reply.shared_resource_id,
            reply.created_at as owner_created_at,
            relationship.created_at as relationship_created_at,
            3 as relationship_order
        from visible_replies reply
        cross join lateral (
            select link.source_id, link.target_id, link.relationship_type, link.created_at
            from public.content_entities_relationships link
            where link.source_id = reply.id
              and (link.relationship_type = 'reference' or link.relationship_type is null)
            offset 0
        ) relationship
        where not (
            (select flags.exclude_private from include_flags flags)
            and exists (
                select 1
                from public.content_entities reference_target
                where reference_target.id = relationship.target_id
                  and reference_target.type = 'annotation'
                  and coalesce(reference_target.metadata->>'private', 'false') = 'true'
            )
        )
        order by relationship.source_id, relationship.target_id, relationship.relationship_type, relationship.created_at
    ),
    result_annotation_relationships as (
        select
            annotation.id as source_id,
            p_result_content_entity_id as target_id,
            'reference'::text as relationship_type,
            annotation.scope_order,
            annotation.shared_resource_created_at,
            annotation.shared_resource_id,
            annotation.created_at as owner_created_at,
            annotation.created_at as relationship_created_at,
            0 as relationship_order
        from included_annotations annotation
    ),
    all_relationships as (
        select * from result_annotation_relationships
        union all
        select * from annotation_reference_relationships
        union all
        select * from reply_relationships
        union all
        select * from reply_reference_relationships
    ),
    reference_target_entities as (
        select distinct
            ref_ce.id,
            ref_ce.created_at
        from (
            select target_id
            from annotation_reference_relationships
            union
            select target_id
            from reply_reference_relationships
        ) reference_target
        join public.content_entities ref_ce on ref_ce.id = reference_target.target_id
    ),
    entity_payloads as (
        select distinct on (annotation.id)
            annotation.id,
            public.memex_compose_recent_content_entity_payload(
                annotation.id,
                annotation.id,
                'annotation',
                annotation.user_id,
                annotation.external_id,
                annotation.created_at,
                annotation.updated_at,
                annotation.metadata,
                '{}'::uuid[]
            ) as payload,
            annotation.scope_order,
            annotation.shared_resource_created_at,
            annotation.shared_resource_id,
            annotation.created_at,
            0 as payload_order
        from included_annotations annotation

        union all

        select distinct on (reply.id)
            reply.id,
            public.memex_compose_recent_content_entity_payload(
                reply.id,
                reply.id,
                'annotation',
                reply.user_id,
                reply.external_id,
                reply.created_at,
                reply.updated_at,
                reply.metadata,
                '{}'::uuid[]
            ) as payload,
            reply.scope_order,
            reply.shared_resource_created_at,
            reply.shared_resource_id,
            reply.created_at,
            1 as payload_order
        from visible_replies reply

        union all

        select distinct on (ref_ce.id)
            ref_ce.id,
            public.memex_build_lightweight_content_entity_payload(
                p_user_id,
                ref_ce.id,
                null::uuid
            ) as payload,
            2 as scope_order,
            null::timestamptz as shared_resource_created_at,
            null::uuid as shared_resource_id,
            ref_ce.created_at,
            2 as payload_order
        from reference_target_entities ref_ce
    )
    select
        coalesce((
            select jsonb_agg(
                jsonb_build_object(
                    'sourceId', relationship.source_id,
                    'targetId', relationship.target_id,
                    'relationshipType', relationship.relationship_type,
                    'sharedResourceId', relationship.shared_resource_id
                )
                order by
                    relationship.scope_order,
                    relationship.shared_resource_created_at nulls first,
                    relationship.shared_resource_id nulls first,
                    relationship.owner_created_at,
                    relationship.relationship_order,
                    relationship.relationship_created_at,
                    relationship.target_id
            )
            from all_relationships relationship
        ), '[]'::jsonb) as reference_relationships,
        coalesce((
            select jsonb_agg(
                entity_payload.payload
                order by
                    entity_payload.scope_order,
                    entity_payload.shared_resource_created_at nulls first,
                    entity_payload.shared_resource_id nulls first,
                    entity_payload.created_at,
                    entity_payload.payload_order,
                    entity_payload.id
            )
            from entity_payloads entity_payload
            where entity_payload.payload is not null
        ), '[]'::jsonb) as referenced_entity_payloads;
$$;
