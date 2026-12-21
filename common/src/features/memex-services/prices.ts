// What memex.garden charges for its services. memex.garden publishes these at
// /api/prices, and a self-hosted server shows what it reads there, so a price
// change on memex.garden needs no update of the servers.

import { z } from 'zod'
import { MANAGED_CONTENT_FETCH_USAGE_MICROS } from '../entitlements/constants'
import { USAGE_MICROS_PER_CREDIT } from '../entitlements/utils/usage-balance'
import { USD_MICROS_PER_USD } from '../usage-pricing/types'
import { MEMEX_SERVICES_MARKUP } from './contracts'

export const MEMEX_PRICES_FUNCTION = 'prices'

export type MemexPrices = {
    /** Usage micros for one item that memex.garden fetches, by content type. */
    contentFetchMicros: Record<string, number>
    /** What a credit pack buys in AI search. */
    aiSearch: {
        packUsd: number
        libraryEntries: number
        searches: number
        wordsPerCredit: number
    }
}

// What OpenRouter charges for EMBED_MODEL text, and the usual English ratio.
// The charge itself uses the cost that OpenRouter reports; these feed only
// the estimates people read, so update them when the model's price changes.
const EMBEDDING_PROVIDER_USD_PER_MILLION_TOKENS = 0.2
// The chat model calls of a saved item, per million tokens of its text: names
// of people and things (qwen/qwen3.5-flash-02-23, the text in and a tenth of
// it out) and the summary when no AI account is connected (qwen/qwen3.7-flash).
// Images and PDF pages cost extra and are not in the estimate.
const ITEM_CHAT_PROVIDER_USD_PER_MILLION_TOKENS = 0.065 + 0.026 + 0.03
const WORDS_PER_TOKEN = 0.75
// A saved web page, or the transcript of a 7 to 15 minute video.
const TYPICAL_ITEM_WORDS = { short: 1_000, long: 2_000 }
// A search embeds its query and the few names in it.
const TYPICAL_SEARCH_TOKENS = 100
// The model calls of a search with every AI step, in provider USD: the query
// rewrite (openai/gpt-6-luna, about 2,900 tokens in without prompt caching and
// 300 out), the Jev rerank of 15 results (about 6,500 tokens) and the Jev
// query checks (about 750 tokens). Jev bills $0.042 per million input tokens
// and nothing for output (typesafe.ai/pricing). Update a figure when a model,
// its price or a prompt changes.
const TYPICAL_SEARCH_CHAT_USD = 0.00044 + 0.00027 + 0.00003
const ESTIMATE_PACK_USD = 10

const usdPerToken =
    (EMBEDDING_PROVIDER_USD_PER_MILLION_TOKENS / 1_000_000) *
    MEMEX_SERVICES_MARKUP
const usdPerWord =
    (((EMBEDDING_PROVIDER_USD_PER_MILLION_TOKENS +
        ITEM_CHAT_PROVIDER_USD_PER_MILLION_TOKENS) /
        1_000_000) *
        MEMEX_SERVICES_MARKUP) /
    WORDS_PER_TOKEN
const roundTo = (value: number, step: number): number =>
    Math.round(value / step) * step
const itemsForPack = (words: number): number =>
    ESTIMATE_PACK_USD / (usdPerWord * words)

/** The prices of the running release. Only memex.garden answers with them; a self-hosted server reads memex.garden's. */
export const MEMEX_PRICES: MemexPrices = {
    contentFetchMicros: MANAGED_CONTENT_FETCH_USAGE_MICROS,
    aiSearch: {
        packUsd: ESTIMATE_PACK_USD,
        libraryEntries: roundTo(
            (itemsForPack(TYPICAL_ITEM_WORDS.long) +
                itemsForPack(TYPICAL_ITEM_WORDS.short)) /
                2,
            100,
        ),
        searches: roundTo(
            ESTIMATE_PACK_USD /
                (usdPerToken * TYPICAL_SEARCH_TOKENS +
                    TYPICAL_SEARCH_CHAT_USD * MEMEX_SERVICES_MARKUP),
            100,
        ),
        wordsPerCredit: roundTo(
            USAGE_MICROS_PER_CREDIT / USD_MICROS_PER_USD / usdPerWord,
            100,
        ),
    },
}

const count = (value: number): string => value.toLocaleString('en-US')

export const formatAiSearchEstimate = ({ aiSearch }: MemexPrices): string =>
    `$${aiSearch.packUsd} covers ~${count(aiSearch.libraryEntries)} library entries or ~${count(aiSearch.searches)} AI searches.`

export const formatEmbeddingPrice = ({ aiSearch }: MemexPrices): string =>
    `about 1 credit for every ${count(aiSearch.wordsPerCredit)} words`

const amount = z.number().finite().nonnegative()
const memexPricesSchema = z.object({
    contentFetchMicros: z.record(z.string(), amount),
    aiSearch: z.object({
        packUsd: amount,
        libraryEntries: amount,
        searches: amount,
        wordsPerCredit: amount,
    }),
})

/** The prices in a response of memex.garden; throws when it is not a price list. */
export const parseMemexPrices = (value: unknown): MemexPrices =>
    memexPricesSchema.parse(value)
