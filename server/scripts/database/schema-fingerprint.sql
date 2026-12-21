-- One row per selected database object with an MD5 of its definition.
-- The fingerprint excludes the memex_auth schema. Compare the output from a
-- new database built from migrations with the output from another database.
-- For production, use pnpm run db:guard:sql:read "$(cat <this file>)".
-- A difference is schema drift.
with app_schemas(nspname) as (
    values ('public'), ('private'), ('memex_migrations')
),
app_relations as (
    -- A missing ACL means the owner's default; compare it as that.
    select c.oid, c.relkind, n.nspname, c.relname,
           coalesce(c.relacl, pg_catalog.acldefault(
               case when c.relkind = 'S' then 's' else 'r' end::"char", c.relowner)) as relacl
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join app_schemas s on s.nspname = n.nspname
    where not exists (
        select 1 from pg_catalog.pg_depend d
        where d.classid = 'pg_catalog.pg_class'::regclass
          and d.objid = c.oid and d.deptype = 'e'
    )
),
objects(kind, name, definition) as (
    select 'relation', r.nspname || '.' || r.relname,
           r.relkind::text || ' ' || coalesce((
               select string_agg(
                   a.attname || ' ' || pg_catalog.format_type(a.atttypid, a.atttypmod)
                       || case when a.attnotnull then ' not null' else '' end
                       || coalesce(' default ' || pg_catalog.pg_get_expr(ad.adbin, ad.adrelid), ''),
                   ', ' order by a.attname)
               from pg_catalog.pg_attribute a
               left join pg_catalog.pg_attrdef ad
                   on ad.adrelid = a.attrelid and ad.adnum = a.attnum
               where a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
           ), '')
    from app_relations r
    where r.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
    union all
    select 'view', r.nspname || '.' || r.relname, pg_catalog.pg_get_viewdef(r.oid)
    from app_relations r
    where r.relkind in ('v', 'm')
    union all
    select 'grant', r.nspname || '.' || r.relname,
           coalesce((select string_agg(x::text, ',' order by x::text)
                     from unnest(r.relacl) x), '')
    from app_relations r
    where r.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
    union all
    select 'row security', r.nspname || '.' || r.relname,
           c.relrowsecurity::text || ' ' || c.relforcerowsecurity::text
    from app_relations r
    join pg_catalog.pg_class c on c.oid = r.oid
    where r.relkind in ('r', 'p')
    union all
    select 'index', r.nspname || '.' || r.relname, pg_catalog.pg_get_indexdef(r.oid)
    from app_relations r
    where r.relkind in ('i', 'I')
    union all
    select 'constraint', con.conrelid::regclass::text || '.' || con.conname,
           pg_catalog.pg_get_constraintdef(con.oid)
    from pg_catalog.pg_constraint con
    join pg_catalog.pg_namespace n on n.oid = con.connamespace
    join app_schemas s on s.nspname = n.nspname
    union all
    select 'function', p.oid::regprocedure::text,
           pg_catalog.pg_get_functiondef(p.oid) || ' acl ' || coalesce((
               select string_agg(x::text, ',' order by x::text)
               from unnest(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) x), '')
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    join app_schemas s on s.nspname = n.nspname
    where p.prokind in ('f', 'p', 'w')
      and not exists (
          select 1 from pg_catalog.pg_depend d
          where d.classid = 'pg_catalog.pg_proc'::regclass
            and d.objid = p.oid and d.deptype = 'e'
      )
    union all
    select 'type', t.typnamespace::regnamespace::text || '.' || t.typname,
           t.typtype::text || ' ' || coalesce((
               select string_agg(e.enumlabel, ',' order by e.enumsortorder)
               from pg_catalog.pg_enum e where e.enumtypid = t.oid
           ), '')
    from pg_catalog.pg_type t
    join pg_catalog.pg_namespace n on n.oid = t.typnamespace
    join app_schemas s on s.nspname = n.nspname
    where t.typtype in ('e', 'd')
    union all
    select 'trigger', tg.tgrelid::regclass::text || '.' || tg.tgname,
           pg_catalog.pg_get_triggerdef(tg.oid)
    from pg_catalog.pg_trigger tg
    where not tg.tgisinternal
      and tg.tgfoid in (
          select p.oid from pg_catalog.pg_proc p
          join pg_catalog.pg_namespace n on n.oid = p.pronamespace
          join app_schemas s on s.nspname = n.nspname
      )
    union all
    select 'policy', pol.schemaname || '.' || pol.tablename || '.' || pol.policyname,
           concat_ws(' | ', pol.permissive, pol.roles::text, pol.cmd, pol.qual, pol.with_check)
    from pg_catalog.pg_policies pol
    where pol.schemaname in ('public', 'private', 'storage', 'realtime')
    union all
    select 'publication', pt.pubname || ' ' || pt.schemaname || '.' || pt.tablename, ''
    from pg_catalog.pg_publication_tables pt
    where pt.schemaname in ('public', 'private')
    union all
    select 'extension', e.extname, e.extnamespace::regnamespace::text
    from pg_catalog.pg_extension e
    union all
    select 'role setting', r.rolname, array_to_string(rs.setconfig, ',')
    from pg_catalog.pg_db_role_setting rs
    join pg_catalog.pg_roles r on r.oid = rs.setrole
    where r.rolname in ('anon', 'authenticated', 'authenticator', 'service_role')
    union all
    -- A command can hold a per-database credential; it is masked before hashing.
    select 'scheduled job', j.jobname,
           j.schedule || ' ' || regexp_replace(j.command, '[0-9a-f]{64}', 'credential', 'g')
    from cron.job j
)
select kind, name, md5(definition) as hash
from objects
order by kind, name
