import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from './database.types'
export type CommonDatabase = Database
export type CommonJson = Json

type Client = SupabaseClient<Database>
type Channel = ReturnType<Client['channel']>
export type CommonDatabaseClient = Pick<
    Client,
    | 'auth'
    | 'from'
    | 'schema'
    | 'rpc'
    | 'functions'
    | 'getChannels'
    | 'removeChannel'
    | 'removeAllChannels'
> & {
    channel(...args: Parameters<Client['channel']>): Channel | Promise<Channel>
} & (
        | { realtime: Client['realtime'] }
        | {
              realtime: Pick<Client['realtime'], 'setAuth'>
              loadRealtime(): Promise<Client['realtime']>
          }
    )

type WithoutAuth<T> = T extends { auth: unknown } ? Omit<T, 'auth'> : never
export type CommonDataClient = WithoutAuth<CommonDatabaseClient>
