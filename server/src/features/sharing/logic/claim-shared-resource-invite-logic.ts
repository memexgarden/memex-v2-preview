import type {
    ClaimSharedResourceInviteInput,
    ClaimSharedResourceInviteOutput,
} from '@app/common/features/sharing/types'
import type { FunctionHandlerDeps } from '~/functions/types'
import { normalizeInviteEmail } from '../utils'

export class ClaimSharedResourceInviteLogic {
    constructor(private readonly deps: FunctionHandlerDeps) {}

    async execute(params: {
        input: ClaimSharedResourceInviteInput
        userId: string
    }): Promise<ClaimSharedResourceInviteOutput> {
        const invite =
            await this.deps.storage.sharing.getActiveSharedResourceInviteById(
                params.input.inviteId,
            )
        if (invite == null) {
            throw new Error('Shared invite not found')
        }
        if (
            invite.accepted_by_user_id != null &&
            invite.accepted_by_user_id !== params.userId
        ) {
            throw new Error('This shared invite has already been claimed')
        }

        if (invite.invited_email_normalized != null) {
            const { user, error } =
                await this.deps.services.authAdmin.getUserById(params.userId)
            if (error || !user?.email) {
                throw new Error(
                    'Authenticated user is missing an email address',
                )
            }
            if (
                normalizeInviteEmail(user.email) !==
                invite.invited_email_normalized
            ) {
                throw new Error(
                    'This shared invite does not match the authenticated email address',
                )
            }
        }

        await this.deps.storage.sharing.createSharedResourceGrantIfAbsent({
            sharedResourceId: invite.shared_resource_id,
            granteeUserId: params.userId,
            role: invite.role,
        })
        if (invite.accepted_by_user_id == null || invite.accepted_at == null) {
            await this.deps.storage.sharing.markSharedResourceInviteAccepted({
                inviteId: invite.id,
                acceptedByUserId: params.userId,
            })
        }
        return { sharedResourceId: invite.shared_resource_id }
    }
}
