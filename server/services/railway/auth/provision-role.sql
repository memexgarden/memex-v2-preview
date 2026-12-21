-- Applied by the instance installer after the migrations, never by an HTTP
-- handler. The migrations create memex_auth_service and authenticator without
-- a login. This gives each a login with its instance password: Memex Auth
-- logs in as memex_auth_service, PostgREST as authenticator.
do $role$
declare
    runtime_verifiers jsonb := current_setting('memex.install_runtime_verifiers')::jsonb;
    runtime_role text;
    verifier text := current_setting('memex.install_auth_verifier', true);
    authenticator_verifier text := current_setting('memex.install_authenticator_verifier', true);
begin
    if runtime_verifiers ? 'memex_core_pg' then
        if verifier is null or authenticator_verifier is null then
            raise exception 'Missing installer credentials';
        end if;
        if verifier not like 'SCRAM-SHA-256$%' or authenticator_verifier not like 'SCRAM-SHA-256$%' then
            raise exception 'Expected a SCRAM verifier';
        end if;
        if not exists (select from pg_roles where rolname = 'memex_auth_service')
            or not exists (select from pg_roles where rolname = 'authenticator') then
            raise exception 'Apply the Memex migrations before provisioning memex_auth_service and authenticator';
        elsif exists (select from pg_roles where rolname in ('memex_auth_service', 'authenticator')
            and (rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls)) then
            raise exception 'Unexpected privileges on memex_auth_service or authenticator';
        end if;
        execute format('alter role memex_auth_service login password %L', verifier);
        execute format('grant connect on database %I to memex_auth_service', current_database());
        execute format('alter role authenticator login password %L', authenticator_verifier);
        execute format('grant connect on database %I to authenticator', current_database());
    end if;
    foreach runtime_role in array array['memex_always_on_pg','memex_serverless_pg',
        'memex_core_pg','memex_worker_listener','memex_realtime']
    loop
        if runtime_role in ('memex_always_on_pg', 'memex_serverless_pg', 'memex_core_pg')
           and (runtime_role = 'memex_core_pg') <> (runtime_verifiers ? 'memex_core_pg') then
            continue;
        end if;
        verifier := runtime_verifiers ->> runtime_role;
        if verifier is null or verifier not like 'SCRAM-SHA-256$%' or not exists (
            select from pg_roles where rolname = runtime_role and not rolsuper
              and not rolcreaterole and not rolcreatedb and not rolbypassrls
              and rolreplication = (runtime_role = 'memex_realtime')
              and not pg_has_role(oid, 'service_role', 'MEMBER')
        ) then
            raise exception 'Missing or unsafe runtime login %', runtime_role;
        end if;
        execute format('alter role %I login password %L', runtime_role, verifier);
        execute format('grant connect on database %I to %I', current_database(), runtime_role);
    end loop;
end
$role$;
