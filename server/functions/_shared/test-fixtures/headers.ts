/// <reference lib="deno.ns" />
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import type { Database as EdgeDatabase } from '../vendored/common/storage/database.types.ts'

export const MEMEX_TEST_FIXTURE_BUNDLE_HEADER = 'x-memex-test-fixture-bundle'

export function resolveFixtureBundleId(params: {
    request: Request
    allowFixtures: boolean
}): string | null {
    if (!params.allowFixtures) {
        return null
    }

    const bundleId =
        params.request.headers.get(MEMEX_TEST_FIXTURE_BUNDLE_HEADER)?.trim() ??
        ''

    return bundleId.length > 0 ? bundleId : null
}

export function getForwardedFixtureHeaders(params: {
    request: Request
    allowFixtures: boolean
}): Record<string, string> {
    const bundleId = resolveFixtureBundleId(params)
    if (!bundleId) {
        return {}
    }

    return {
        [MEMEX_TEST_FIXTURE_BUNDLE_HEADER]: bundleId,
    }
}

export function attachForwardedFixtureHeaders(
    db: SupabaseClient<EdgeDatabase>,
    headers: Record<string, string>,
): void {
    if (Object.keys(headers).length === 0) {
        return
    }

    const originalInvoke = db.functions.invoke.bind(db.functions)

    ;(
        db.functions as typeof db.functions & {
            invoke: typeof originalInvoke
        }
    ).invoke = ((
        functionName: string,
        options?: {
            body?: unknown
            headers?: Record<string, string>
        },
    ) =>
        originalInvoke(functionName, {
            ...options,
            headers: {
                ...headers,
                ...(options?.headers ?? {}),
            },
        })) as typeof originalInvoke
}
