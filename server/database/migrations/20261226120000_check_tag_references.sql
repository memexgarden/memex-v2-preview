-- RLS binds direct writes to the caller. The server supplies the same user_id
-- for saves that run with service privileges. Check after library resolution.
create function private.check_note_tag_reference() returns trigger
language plpgsql security definer
set search_path = pg_catalog
as $$
begin
    if tg_op = 'UPDATE' and new.user_id = old.user_id
       and new.tag_id = old.tag_id and new.content_entity_id = old.content_entity_id
       and new.user_library_id is not distinct from old.user_library_id then
        return new;
    end if;

    if exists (
        select 1 from public.content_entities
        where type = 'annotation' and id in (
            new.content_entity_id,
            (select content_id from public.user_content_entities where id = new.user_library_id)
        )
    ) and not public.memex_user_can_read_tag(new.user_id, new.tag_id) then
        raise exception 'Tag is not accessible' using errcode = '42501';
    end if;
    return new;
end;
$$;

revoke all on function private.check_note_tag_reference() from public;
create trigger check_note_tag_reference
after insert or update of user_id, tag_id, user_library_id, content_entity_id
on public.user_content_entity_tags
for each row execute function private.check_note_tag_reference();

create function private.check_rule_tag_references() returns trigger
language plpgsql security definer
set search_path = pg_catalog
as $$
begin
    -- Tag deletion promotes a remaining action even if its share has since
    -- ended. Cleanup must not require renewed access to an existing reference.
    if tg_op = 'UPDATE' and pg_trigger_depth() > 1
       and new.user_id = old.user_id
       and new.condition_expression is not distinct from old.condition_expression
       and new.add_tag_ids <@ old.add_tag_ids
       and (new.tag_id is null or new.tag_id = any(old.add_tag_ids) or new.tag_id = old.tag_id) then
        return new;
    end if;

    if tg_op = 'INSERT' or new.user_id <> old.user_id
       or new.tag_id is distinct from old.tag_id or new.add_tag_ids <> old.add_tag_ids then
        if exists (
            select 1
            from unnest(new.add_tag_ids || array_remove(array[new.tag_id], null)) as action(tag_id)
            where not public.memex_user_can_read_tag(new.user_id, action.tag_id)
        ) then
            raise exception 'Tag is not accessible' using errcode = '42501';
        end if;
    end if;

    if tg_op = 'INSERT' or new.user_id <> old.user_id
       or new.condition_expression is distinct from old.condition_expression then
        if exists (
            select 1
            from jsonb_path_query(new.condition_expression, '$.**.tagId') as ref(value)
            where case
                when jsonb_typeof(ref.value) <> 'string'
                  or not pg_input_is_valid(ref.value #>> '{}', 'uuid') then true
                when public.memex_user_can_read_tag(new.user_id, (ref.value #>> '{}')::uuid) then false
                -- A deleted tag can survive in a condition. Never carry an
                -- existing private tag across a revocation or owner change.
                else not (
                    tg_op = 'UPDATE' and old.user_id = new.user_id
                    and not exists (
                        select 1 from public.user_tags where id = (ref.value #>> '{}')::uuid
                    )
                    and exists (
                        select 1 from jsonb_path_query(old.condition_expression, '$.**.tagId') prior(value)
                        where prior.value = ref.value
                    )
                )
            end
        ) then
            raise exception 'Tag is not accessible' using errcode = '42501';
        end if;
    end if;
    return new;
end;
$$;

revoke all on function private.check_rule_tag_references() from public;
create trigger check_rule_tag_references
after insert or update of user_id, tag_id, add_tag_ids, condition_expression
on public.user_auto_tagging_rules
for each row execute function private.check_rule_tag_references();
