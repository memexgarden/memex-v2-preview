# Installer only. The runtime has no role creation privileges. Realtime
# keeps its tables in two schemas it does not create itself: _realtime for its
# own state and realtime for each tenant. Its tenant migrations also grant to
# the API roles, which the Memex migrations create later with the same
# attributes when they are missing, and to dashboard_user and supabase_admin.
# Memex uses neither; without them tenant setup stops part way.
{:ok, _} = Application.ensure_all_started(:postgrex)

{:ok, conn} =
  Postgrex.start_link(
    hostname: System.fetch_env!("DB_HOST"),
    port: String.to_integer(System.fetch_env!("DB_PORT")),
    database: System.fetch_env!("DB_NAME"),
    username: System.fetch_env!("DB_USER"),
    password: System.fetch_env!("DB_PASSWORD"),
    socket_options: if(System.get_env("DB_IP_VERSION") == "ipv6", do: [:inet6], else: [])
  )

Postgrex.query!(
  conn,
  ~S"""
  do $$
  begin
      create schema if not exists _realtime;
      create schema if not exists realtime;
      if not exists (select from pg_roles where rolname = 'anon') then
          create role anon nologin noinherit;
      end if;
      if not exists (select from pg_roles where rolname = 'authenticated') then
          create role authenticated nologin noinherit;
      end if;
      if not exists (select from pg_roles where rolname = 'service_role') then
          create role service_role nologin noinherit bypassrls;
      end if;
      if not exists (select from pg_roles where rolname = 'dashboard_user') then
          create role dashboard_user nologin noinherit;
      end if;
      if not exists (select from pg_roles where rolname = 'supabase_admin') then
          create role supabase_admin nologin noinherit;
      end if;
  end
  $$
  """,
  []
)

# Do not put an administrator credential back in an existing tenant on upgrade.
case Postgrex.query!(conn, "select to_regclass('realtime.messages') is not null", []).rows do
  [[true]] -> IO.puts("MEMEX_REALTIME_PREPARED")
  [[false]] -> :ok
end
