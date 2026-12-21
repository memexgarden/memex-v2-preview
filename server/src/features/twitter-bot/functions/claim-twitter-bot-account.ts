import type { WrapperDeps, WrapperOptions } from '@shared/wrapper.ts'
import type { ClaimTwitterBotAccountInput } from '../types'

export async function claimTwitterBotAccount(
    payload: ClaimTwitterBotAccountInput,
    { twitterBotWorkflow, userId }: WrapperDeps,
) {
    return twitterBotWorkflow.claimAccount({ payload, userId })
}

export const claimTwitterBotAccountOptions: WrapperOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
}
