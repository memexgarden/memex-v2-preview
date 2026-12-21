import type { EncryptedValue } from '../security/encryption'

interface PendingLogin<Identity> {
    expiresAt: number
    identity?: Identity
    credential?: EncryptedValue
    accessHash?: string
    claiming?: Promise<void>
}

export interface ClaimDependencies<Identity> {
    getSubjects: (userId: string) => Promise<Set<string>>
    decrypt: (credential: EncryptedValue) => string
    attach: (
        userId: string,
        identity: Identity,
        credential: string,
    ) => Promise<void>
}

/** Each provider indexes only logins that completed the code exchange. */
export class PendingLoginBridge<Identity extends { subject: string }> {
    private readonly bySubject = new Map<string, Set<PendingLogin<Identity>>>()

    add(login: PendingLogin<Identity>): void {
        const subject = login.identity?.subject
        if (!subject) throw new Error('Missing login subject')
        const pending =
            this.bySubject.get(subject) ?? new Set<PendingLogin<Identity>>()
        pending.add(login)
        this.bySubject.set(subject, pending)
    }

    remove(login: PendingLogin<Identity>): void {
        const subject = login.identity?.subject
        if (!subject) return
        const pending = this.bySubject.get(subject)
        pending?.delete(login)
        if (!pending?.size) this.bySubject.delete(subject)
    }

    async claimForUser(
        userId: string,
        deps: ClaimDependencies<Identity>,
    ): Promise<void> {
        if (!this.bySubject.size) return
        const subjects = await deps.getSubjects(userId)
        for (const subject of subjects) {
            const pending = this.bySubject.get(subject)
            if (!pending) continue
            for (const login of pending) {
                if (login.claiming) {
                    await login.claiming
                    continue
                }
                if (
                    login.expiresAt <= Date.now() ||
                    !login.accessHash ||
                    login.identity?.subject !== subject ||
                    !login.credential
                )
                    continue
                login.claiming = deps.attach(
                    userId,
                    login.identity,
                    deps.decrypt(login.credential),
                )
                try {
                    await login.claiming
                    login.credential = undefined
                    this.remove(login)
                } finally {
                    login.claiming = undefined
                }
            }
        }
    }
}
