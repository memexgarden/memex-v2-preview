/// <reference lib="deno.ns" />
import { createFunctionHandler } from '../_shared/wrapper.ts'
import {
    getCurrentUserSettings,
    getCurrentUserSettingsOptions,
} from '../_shared/vendored/server-src/features/settings/functions/get-current-user-settings.ts'

Deno.serve(
    createFunctionHandler(
        getCurrentUserSettingsOptions,
        getCurrentUserSettings,
    ),
)
