update memex_auth."user"
set app_metadata = app_metadata ||
    jsonb_build_object('account_type', 'demo_readonly')
where id = '11111111-1111-4111-8111-111111111111'::uuid;

insert into private.read_only_auth_users (user_id)
values ('11111111-1111-4111-8111-111111111111'::uuid)
on conflict (user_id) do nothing;
