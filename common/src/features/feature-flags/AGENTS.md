# Feature Flag Agent Notes

This file applies to feature flag work in `common/src/features/feature-flags/` and
to frontend/backend code that uses these helpers.

## Source Of Truth

Feature flags are defined in `FEATURE_FLAG_DEFINITIONS`.

Each flag must include:

- `id`: stable string used in settings and gate calls
- `label`: Settings UI label
- `description`: Settings UI helper text when useful
- `channel`: optional; `admin` is visible/manageable only for feature flag
  admins (`user_profiles.is_admin`, set only by an operator) or dev mode,
  `privateBeta` is visible/manageable for `user_profiles.beta_channel` users
  plus admins, and `publicBeta` is visible/manageable for anyone. If `channel` is omitted, `adminOnly: true`
  defaults to `admin`. Otherwise the default is `publicBeta`.
- `allowedPlanIds`: optional. An empty or omitted list allows all plans.
  With a nonempty list, only users on a listed plan can enable the flag.

All flags default off. Do not add environment-only defaults or remote fallback
state unless the product behavior is explicitly changed.

## Persistence

User choices are synced through `user_profiles.settings` as
`featureFlags.config[flagId] = boolean`.

When adding a flag, add only the registry definition. The settings hydration
code backfills the new key to `false` and ignores unknown stored ids.

## UI Gating

Use `useFeatureFlag(flagId)` when the flag affects logic, props, event handlers,
menus, route choices, or anything where inline JSX gating would be awkward.

Use `<FeatureFlagGate flag="flagId">{children}</FeatureFlagGate>` for simple
render gating. The gate renders a React fragment when enabled and `null` when
disabled, so it does not add a DOM wrapper or affect layout flow.

Do not duplicate admin or plan checks in UI call sites. Use the shared resolver
or the hook/gate.

## Backend Gating

Use `FeatureFlagsLogic` from `server/src/features/feature-flags/logic` when a
backend path must be gated.

- `isFeatureEnabledForUser(userId, flagId)` returns a boolean.
- `requireFeatureForUser(userId, flagId)` throws `FeatureFlagAccessError` with
  code `FEATURE_FLAG_DISABLED`.

Construct the class in a composition root in `server/src/features/core/live`.
Search and MCP code calls `isFeatureEnabledForUser` of its runtime workflow,
which passes the dependencies of the request to the class.

Backend access requires the saved flag value to be enabled and all access rules
to pass.

## Tests

For a change to a real flag, update or add focused tests that cover:

- the flag defaulting to off
- Settings visibility for admin-only flags
- Settings disabled state for entitlement-gated flags
- UI gate or hook behavior at the affected call site
- backend gating behavior when the backend path is flagged
