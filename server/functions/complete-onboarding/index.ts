/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    completeOnboarding,
    completeOnboardingOptions,
} from '../_shared/vendored/server-src/features/onboarding/functions/complete-onboarding.ts'

const handler = createFunctionHandler(
    completeOnboardingOptions,
    completeOnboarding,
)

Deno.serve(handler)
