import { Logic } from '@app/common/features/core/logic/logic'
import type { AgentCreateUserInput, AgentCreateUserOutput } from '../types'
import type {
    BackendLogicProps,
    UserInitializationWorkflow,
} from '../../../functions/types'
import type { UsersAccountLogic } from '../../users/types'
import { ensureMcpApiKey } from '../../users/logic/ensure-mcp-api-key'

export const AGENT_CREATE_USER_RECOVERY_HINT =
    'To recover/get API key later, open memex.garden/auth and reset their password; then generate key in Settings.'

function normalizeEmail(value: string): string {
    return value.trim().toLowerCase()
}

function getString(value: unknown): string | undefined {
    return typeof value === 'string' ? value.trim() : undefined
}

type AgentCreateUserDeps = BackendLogicProps<never, 'authAdmin'> & {
    users: Pick<UsersAccountLogic, 'getUser' | 'getUserByEmail' | 'updateUser'>
    getServerTimestamp: () => number
    initializeUser: (
        input: Omit<
            Parameters<UserInitializationWorkflow['initializeUser']>[0],
            'storage' | 'services'
        >,
    ) => Promise<unknown>
}

async function findAuthUserByEmail(
    authAdmin: AgentCreateUserDeps['services']['authAdmin'],
    email: string,
): Promise<string | null> {
    const targetEmail = normalizeEmail(email)
    let page = 1

    while (true) {
        const {
            users,
            page: currentPage,
            totalPages,
            error,
        } = await authAdmin.listUsers({
            page,
            perPage: 1000,
        })

        if (error) {
            throw new Error(
                `Failed to list users: ${error.message || JSON.stringify(error)}`,
            )
        }

        const found = users.find(
            (user) => normalizeEmail(user.email ?? '') === targetEmail,
        )
        if (found) {
            return found.id
        }

        const nextPage = currentPage + 1
        if (!totalPages || nextPage > totalPages) {
            break
        }
        page = nextPage
    }

    return null
}

export class AgentCreateUserLogic extends Logic<
    AgentCreateUserDeps,
    Record<string, never>
> {
    constructor(deps: AgentCreateUserDeps) {
        super({ deps, initialState: {} })
    }

    async create(
        payload: AgentCreateUserInput,
    ): Promise<AgentCreateUserOutput | { existingUserEmail: string }> {
        const { users, services, getServerTimestamp, initializeUser } =
            this.deps

        const targetUserEmail = normalizeEmail(
            getString(payload?.targetUserEmail) ?? '',
        )
        if (!targetUserEmail) {
            throw new Error('targetUserEmail is required')
        }

        const existingAuthUserId = await findAuthUserByEmail(
            services.authAdmin,
            targetUserEmail,
        )
        const existingProfile = await users.getUserByEmail(targetUserEmail)

        if (existingAuthUserId || existingProfile) {
            return { existingUserEmail: targetUserEmail }
        }

        const targetUserName = getString(payload?.targetUserName)
        const targetUserPicture = getString(payload?.targetUserPicture)

        const { user: createdAuthUser, error } =
            await services.authAdmin.createUser({
                email: targetUserEmail,
                emailConfirm: true,
                userMetadata: {
                    full_name: targetUserName,
                    avatar_url: targetUserPicture,
                },
            })

        if (error) {
            const isDuplicate = /already|duplicate|exists/i.test(
                String(error.message || error),
            )
            if (!isDuplicate) {
                throw new Error(
                    `Failed to create auth user: ${error.message || error}`,
                )
            }

            return { existingUserEmail: targetUserEmail }
        }

        if (!createdAuthUser) {
            throw new Error('Auth user creation returned no user')
        }

        await initializeUser({
            email: targetUserEmail,
            userId: createdAuthUser.id,
            now: getServerTimestamp(),
            name: targetUserName,
            picture: targetUserPicture,
        })

        const apiKey = await ensureMcpApiKey(createdAuthUser.id, users)

        return {
            userId: createdAuthUser.id,
            userEmail: targetUserEmail,
            isNewUser: true,
            apiKey,
            recoveryHint: AGENT_CREATE_USER_RECOVERY_HINT,
        }
    }
}
