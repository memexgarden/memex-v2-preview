import { userReader } from './session-wire.mjs'

export class AuthAccountStorage {
    constructor(pool) {
        this.pool = pool
        const { getWireUser, listWireUsers } = userReader(pool)
        this.getWireUser = getWireUser
        this.listWireUsers = listWireUsers
    }

    async saveTimeZone({ id, zone }) {
        await this.pool.query(
            `UPDATE memex_auth."user" SET user_metadata = user_metadata ||
                jsonb_build_object('memex_client_time_zone', $2::text) WHERE id = $1`,
            [id, zone],
        )
    }

    async claimGuest({ adapter, userId, sessionId, email, hash, expired }) {
        return adapter.transaction(async trx => {
            const count = await trx.updateMany({
                model: 'user',
                where: [{ field: 'id', value: userId }, { field: 'isAnonymous', value: true }],
                update: { email, emailVerified: false, isAnonymous: false, updatedAt: new Date() },
            })
            if (!count) return false
            await trx.create({
                model: 'account',
                data: {
                    userId, providerId: 'credential', accountId: userId,
                    password: hash, createdAt: new Date(), updatedAt: new Date(),
                },
            })
            const current = await trx.update({
                model: 'session', where: [
                    { field: 'id', value: sessionId },
                    { field: 'userId', value: userId },
                    { field: 'expiresAt', operator: 'gt', value: new Date() },
                ],
                update: { memexProvider: 'email' },
            })
            if (!current) throw expired
            await trx.deleteMany({
                model: 'session',
                where: [
                    { field: 'userId', value: userId },
                    { field: 'id', operator: 'ne', value: sessionId },
                ],
            })
            return true
        })
    }

    async deleteUserSessions(adapter, userId) {
        await adapter.deleteUserSessions(userId)
    }

    async listUsers({ limit, offset }) {
        const { rows } = await this.pool.query(
            `select m.id, count(*) over () as total from memex_auth."user" m
              order by m."createdAt", m.id limit $1 offset $2`, [limit, offset],
        )
        return rows
    }

    writeAdmin(action) {
        return this.#runTransaction(async (client) => {
            const result = await action({
                lockUser: async (userId) => {
                    const { rows: [user] } = await client.query(
                        `select m.email, m."emailVerified", m."isAnonymous", m."twoFactorEnabled",
                                memex_auth.is_demo_readonly(m.id) as read_only
                           from memex_auth."user" m where m.id=$1 for update of m`, [userId],
                    )
                    return user
                },
                replacePassword: async ({ userId, hash }) => {
                    const { rowCount } = await client.query(
                        `update memex_auth.account set password=$2, "updatedAt"=now()
                          where "userId"=$1 and "providerId"='credential' and "accountId"=$1::uuid::text and password is not null`,
                        [userId, hash],
                    )
                    return rowCount
                },
                deleteSessions: async (userId) => {
                    await client.query('delete from memex_auth.session where "userId"=$1', [userId])
                },
                deleteVerifications: async (userId) => {
                    await client.query('delete from memex_auth.verification where value=$1', [userId])
                },
                mergeMetadata: async (id, { app, user }) => {
                    if (!Object.keys(app).length && !Object.keys(user).length) return
                    await client.query(`
                        update memex_auth."user" set app_metadata=app_metadata || $2, user_metadata=user_metadata || $3, "updatedAt"=now()
                         where id=$1`, [id, app, user])
                },
                insertUser: async ({ id, email, verified, name }) => {
                    const { rows: [user] } = await client.query(
                        `insert into memex_auth."user" (id,email,"emailVerified",name,"isAnonymous","twoFactorEnabled","createdAt","updatedAt")
                         values (coalesce($1,gen_random_uuid()),$2,$3,$4,false,false,now(),now()) returning id`,
                        [id, email, verified, name],
                    )
                    return user.id
                },
                insertPasswordAccount: async ({ id, hash }) => {
                    await client.query(
                        `insert into memex_auth.account ("providerId","accountId","userId",password,"createdAt","updatedAt")
                         values ('credential',$1::uuid::text,$1,$2,now(),now())`, [id, hash],
                    )
                },
                updateUser: async ({ id, email, verified, name }) => {
                    await client.query(
                        `update memex_auth."user" set email=coalesce($2,email),"emailVerified"=$3,
                          name=coalesce($4,name),"updatedAt"=now() where id=$1`,
                        [id, email, verified, name],
                    )
                },
                deleteUser: async (id) => {
                    await client.query('delete from memex_auth."user" where id=$1', [id])
                },
            })
            await client.query('commit')
            return result
        })
    }

    async #runTransaction(action) {
        const client = await this.pool.connect()
        try {
            await client.query('begin')
            return await action(client)
        } catch (error) {
            await client.query('rollback')
            throw error
        } finally { client.release() }
    }

    runGuestHandoffTransaction(action) {
        return this.#runTransaction((client) => action({
            findHandoff: async (digest) => {
                const { rows: [handoff] } = await client.query(`
                    select h.source_session_id,h.user_id,h.hard_stop,h.inactivity_seconds
                      from memex_auth.guest_session_handoff h
                      join memex_auth."user" m on m.id=h.user_id
                     where h.proof_digest=$1 and (h.redeem_until is null or h.redeem_until>clock_timestamp())
                       and m."isAnonymous" and not coalesce(m."twoFactorEnabled",false)
                       and not memex_auth.is_demo_readonly(m.id)
                       and not exists(select from memex_auth.account a where a."userId"=m.id)
                     for update of h,m`, [digest])
                return handoff
            },
            createGuestSession: async ({ token, handoff, expiresIn }) => {
                const { rows: [session] } = await client.query(`
                    insert into memex_auth.session
                        (token,"userId","expiresAt","createdAt","updatedAt","memexProvider","memexMfaVerified")
                    values ($1,$2,least($3::timestamptz,now()+$4::integer*interval '1 second',
                                        now()+nullif($5::integer,0)*interval '1 second'),now(),now(),'anonymous',false)
                    returning id,"expiresAt","createdAt"`,
                    [token, handoff.user_id, handoff.hard_stop, expiresIn, handoff.inactivity_seconds],
                )
                return session
            },
            consumeProof: async ({ sourceSessionId, sessionId }) => {
                await client.query(`
                    update memex_auth.guest_session_handoff set proof_digest=null,better_auth_session_id=$2
                    where source_session_id=$1`, [sourceSessionId, sessionId])
            },
            getWireUser: (userId, provider) => userReader(client).getWireUser(userId, provider),
            finish: (commit) => client.query(commit ? 'commit' : 'rollback'),
        }))
    }
}
