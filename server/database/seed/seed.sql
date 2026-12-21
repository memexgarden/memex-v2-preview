-- Local development seed data.
--
-- This creates the read-only account used by /dashboard?demo=landing-real-user.
-- Migrations run before all seed files, so seed every fixture before restoring
-- the account's database-level write protection in the final seed file.

\set dedicated_demo false
\getenv dedicated_demo MEMEX_LANDING_DEMO
\if :dedicated_demo
    \set demo_password ''
    \getenv demo_password LANDING_DEMO_PASSWORD
    select length(:'demo_password') < 32 as invalid_password \gset
    \if :invalid_password
        do $$ begin raise exception 'Set LANDING_DEMO_PASSWORD to a random secret of at least 32 characters'; end $$;
    \endif
\else
    \set demo_password 'memex-local-demo-password'
\endif

begin;

delete from private.read_only_auth_users
where user_id = '11111111-1111-4111-8111-111111111111'::uuid;

insert into public.openrouter_models (
    id,
    provider,
    name,
    input_price_per_million,
    output_price_per_million,
    supports_thinking,
    context_window_tokens,
    input_modalities,
    output_modalities,
    raw_metadata,
    is_available,
    refreshed_at
) values (
    'openai/gpt-5-nano',
    'openai',
    'OpenAI: GPT-5 Nano',
    0.05,
    0.4,
    true,
    400000,
    array['text', 'image', 'file'],
    array['text'],
    '{"id": "openai/gpt-5-nano", "name": "OpenAI: GPT-5 Nano", "seeded": true, "supported_parameters": ["include_reasoning", "reasoning"]}'::jsonb,
    true,
    now()
)
on conflict (id) do update set
    provider = excluded.provider,
    name = excluded.name,
    input_price_per_million = excluded.input_price_per_million,
    output_price_per_million = excluded.output_price_per_million,
    supports_thinking = excluded.supports_thinking,
    context_window_tokens = excluded.context_window_tokens,
    input_modalities = excluded.input_modalities,
    output_modalities = excluded.output_modalities,
    raw_metadata = public.openrouter_models.raw_metadata || excluded.raw_metadata,
    is_available = true,
    refreshed_at = greatest(public.openrouter_models.refreshed_at, excluded.refreshed_at),
    updated_at = now();

update public.openrouter_models
set
    is_available = false,
    updated_at = now()
where id = 'openai/gpt-5.5-nano'
    and raw_metadata ->> 'seeded' = 'true';

-- The local demo account signs in with email and password. Its password is a
-- bcrypt hash, as accounts imported from GoTrue have.
insert into memex_auth."user" (
    id,
    name,
    email,
    "emailVerified",
    "isAnonymous",
    "twoFactorEnabled",
    user_metadata,
    "createdAt",
    "updatedAt"
) values (
    '11111111-1111-4111-8111-111111111111',
    'Memex Landing Demo',
    'landingpage-demo@memex.garden',
    true,
    false,
    false,
    '{"name": "Memex Landing Demo"}'::jsonb,
    now(),
    now()
)
on conflict (id) do update set
    name = excluded.name,
    email = excluded.email,
    "emailVerified" = excluded."emailVerified",
    "isAnonymous" = false,
    user_metadata = excluded.user_metadata,
    "updatedAt" = now();

insert into memex_auth.account (
    id,
    "userId",
    "providerId",
    "accountId",
    password,
    "createdAt",
    "updatedAt"
) values (
    '11111111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    'credential',
    '11111111-1111-4111-8111-111111111111',
    extensions.crypt(
        :'demo_password',
        extensions.gen_salt('bf')
    ),
    now(),
    now()
)
on conflict (id) do update set
    password = excluded.password,
    "updatedAt" = now();

insert into public.user_profiles (
    id,
    email,
    picture,
    entitlements,
    settings,
    onboarding_path,
    created_at,
    updated_at,
    is_twitter_bot_placeholder
) values (
    '11111111-1111-4111-8111-111111111111',
    'landingpage-demo@memex.garden',
    null,
    '{"status": "active", "createdAt": 1777860375332, "updatedAt": 1777860390715, "usageBalancePaygMicros": 1000000, "usageBalanceSubscriptionMicros": 0, "usageBalanceAccountingVersion": 2}'::jsonb,
    '{"demoMode": true}'::jsonb,
    '{"completed": true}'::jsonb,
    now(),
    now(),
    false
)
on conflict (id) do update set
    email = excluded.email,
    picture = excluded.picture,
    entitlements = excluded.entitlements,
    settings = excluded.settings,
    onboarding_path = excluded.onboarding_path,
    updated_at = now(),
    is_twitter_bot_placeholder = false;

insert into public.user_public_profiles (
    user_id,
    display_name,
    metadata,
    created_at,
    updated_at
) values (
    '11111111-1111-4111-8111-111111111111',
    'Memex Landing Demo',
    '{}'::jsonb,
    now(),
    now()
)
on conflict (user_id) do update set
    display_name = excluded.display_name,
    metadata = excluded.metadata,
    updated_at = now();

insert into public.user_tags (id, user_id, name, created_at, updated_at)
values
    ('22222222-2222-4222-8222-222222222201', '11111111-1111-4111-8111-111111111111', 'research', now(), now()),
    ('22222222-2222-4222-8222-222222222202', '11111111-1111-4111-8111-111111111111', 'ai', now(), now())
on conflict (id) do update set
    user_id = excluded.user_id,
    name = excluded.name,
    updated_at = now();

commit;
