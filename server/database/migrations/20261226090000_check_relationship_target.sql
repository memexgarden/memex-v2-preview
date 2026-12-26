-- The source policy still applies. Keep the target lookup private because
-- it accepts a user ID and runs with the database owner's privileges.
create function private.check_relationship_target()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
    if (
        coalesce(memex.request_role(), '') in ('anon', 'authenticated')
        or current_setting('role', true) in ('anon', 'authenticated')
    )
       and not coalesce(
           new.target_id = any(public.memex_accessible_content_ids(
               memex.request_user_id(),
               array[new.target_id]
           )),
           false
       ) then
        raise exception 'Target content is not accessible'
            using errcode = '42501';
    end if;

    return new;
end;
$$;

revoke all on function private.check_relationship_target() from public;
create trigger check_relationship_target
before insert or update of source_id, target_id
on public.content_entities_relationships
for each row execute function private.check_relationship_target();
