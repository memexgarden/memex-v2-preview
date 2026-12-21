/* global URL, fetch, process */

import { spawn } from 'node:child_process'

import { applyBackendNetworkDefaults } from '../../server/launcher/network-defaults.mjs'

// The launcher runs this script as its own Node process, so it does not get
// the attempt timeout that the launcher sets. Without it, the catalog fetch
// fails on a network with a round trip over 250 ms.
applyBackendNetworkDefaults()

const DEFAULT_LOCAL_DATABASE_URL =
    'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const databaseUrl =
    process.env.MEMEX_LOCAL_DATABASE_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    DEFAULT_LOCAL_DATABASE_URL

function parsePriceToPerMillion(value) {
    const parsed =
        typeof value === 'string' || typeof value === 'number'
            ? Number(value)
            : Number.NaN

    return Number.isFinite(parsed) ? parsed * 1_000_000 : 0
}

function hasDisplayableModelPricing(model) {
    const promptPrice =
        typeof model.pricing?.prompt === 'string' ||
        typeof model.pricing?.prompt === 'number'
            ? Number(model.pricing.prompt)
            : Number.NaN
    const completionPrice =
        typeof model.pricing?.completion === 'string' ||
        typeof model.pricing?.completion === 'number'
            ? Number(model.pricing.completion)
            : Number.NaN

    return (
        (!Number.isFinite(promptPrice) || promptPrice >= 0) &&
        (!Number.isFinite(completionPrice) || completionPrice >= 0)
    )
}

function parsePositiveNumber(value) {
    const parsed =
        typeof value === 'string' || typeof value === 'number'
            ? Number(value)
            : Number.NaN

    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function parseOpenRouterBenchmarkElo(value) {
    if (
        value == null ||
        typeof value !== 'object' ||
        !Array.isArray(value.design_arena)
    ) {
        return null
    }

    const eloValues = value.design_arena
        .map((entry) =>
            entry != null && typeof entry === 'object'
                ? Number(entry.elo)
                : Number.NaN,
        )
        .filter(Number.isFinite)

    return eloValues.length > 0 ? Math.max(...eloValues) : null
}

function parseStringArray(value) {
    return Array.isArray(value)
        ? value.filter((item) => typeof item === 'string')
        : []
}

function modelSupportsOpenRouterReasoning(model) {
    if (model.reasoning != null) {
        return true
    }

    const supportedParameters = parseStringArray(model.supported_parameters)
    return (
        supportedParameters.includes('reasoning') ||
        supportedParameters.includes('include_reasoning')
    )
}

function getOpenRouterModelProvider(modelId) {
    const separatorIndex = modelId.indexOf('/')
    return separatorIndex > 0 ? modelId.slice(0, separatorIndex) : modelId
}

function isOpenRouterModelsApiRecord(model) {
    return (
        model != null &&
        typeof model === 'object' &&
        typeof model.id === 'string' &&
        model.id.trim().length > 0 &&
        typeof model.name === 'string' &&
        model.name.trim().length > 0 &&
        hasDisplayableModelPricing(model)
    )
}

function mapOpenRouterModelCatalogEntry(model, index) {
    return {
        id: model.id,
        provider: getOpenRouterModelProvider(model.id),
        name: model.name,
        inputPricePerMillion: parsePriceToPerMillion(model.pricing?.prompt),
        outputPricePerMillion: parsePriceToPerMillion(
            model.pricing?.completion,
        ),
        supportsThinking: modelSupportsOpenRouterReasoning(model),
        contextWindowTokens: parsePositiveNumber(model.context_length),
        releaseDateUnixSeconds: parsePositiveNumber(model.created),
        benchmarkElo: parseOpenRouterBenchmarkElo(model.benchmarks),
        popularityRank: index + 1,
        inputModalities: parseStringArray(model.architecture?.input_modalities),
        outputModalities: parseStringArray(
            model.architecture?.output_modalities,
        ),
        rawMetadata: model,
    }
}

function sqlString(value) {
    return `'${String(value).replaceAll("'", "''")}'`
}

function sqlNullableNumber(value) {
    return typeof value === 'number' && Number.isFinite(value)
        ? String(value)
        : 'null'
}

function sqlTextArray(values) {
    return `array[${values.map(sqlString).join(', ')}]::text[]`
}

function createUpsertSql(models, refreshedAt) {
    const rows = models
        .map(
            (model) => `(
                ${sqlString(model.id)},
                ${sqlString(model.provider)},
                ${sqlString(model.name)},
                ${sqlNullableNumber(model.inputPricePerMillion)},
                ${sqlNullableNumber(model.outputPricePerMillion)},
                ${model.supportsThinking ? 'true' : 'false'},
                ${sqlNullableNumber(model.contextWindowTokens)},
                ${sqlNullableNumber(model.releaseDateUnixSeconds)},
                ${sqlNullableNumber(model.benchmarkElo)},
                ${sqlNullableNumber(model.popularityRank)},
                ${sqlTextArray(model.inputModalities)},
                ${sqlTextArray(model.outputModalities)},
                ${sqlString(JSON.stringify(model.rawMetadata))}::jsonb,
                true,
                ${sqlString(refreshedAt)}::timestamptz,
                ${sqlString(refreshedAt)}::timestamptz
            )`,
        )
        .join(',\n')

    return `
begin;

insert into public.openrouter_models (
    id,
    provider,
    name,
    input_price_per_million,
    output_price_per_million,
    supports_thinking,
    context_window_tokens,
    release_date_unix_seconds,
    benchmark_elo,
    popularity_rank,
    input_modalities,
    output_modalities,
    raw_metadata,
    is_available,
    refreshed_at,
    updated_at
) values
${rows}
on conflict (id) do update set
    provider = excluded.provider,
    name = excluded.name,
    input_price_per_million = excluded.input_price_per_million,
    output_price_per_million = excluded.output_price_per_million,
    supports_thinking = excluded.supports_thinking,
    context_window_tokens = excluded.context_window_tokens,
    release_date_unix_seconds = excluded.release_date_unix_seconds,
    benchmark_elo = excluded.benchmark_elo,
    popularity_rank = excluded.popularity_rank,
    input_modalities = excluded.input_modalities,
    output_modalities = excluded.output_modalities,
    raw_metadata = excluded.raw_metadata,
    is_available = true,
    refreshed_at = excluded.refreshed_at,
    updated_at = excluded.updated_at;

update public.openrouter_models
set
    is_available = false,
    updated_at = ${sqlString(refreshedAt)}::timestamptz
where refreshed_at < ${sqlString(refreshedAt)}::timestamptz;

notify pgrst, 'reload schema';

commit;
`
}

async function fetchOpenRouterModels() {
    const modelsUrl = new URL('https://openrouter.ai/api/v1/models')
    modelsUrl.searchParams.set('input_modalities', 'text')
    modelsUrl.searchParams.set('output_modalities', 'text')
    modelsUrl.searchParams.set('sort', 'most-popular')

    const apiKey = process.env.OPENROUTER_API_KEY?.trim()
    const headers = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://memex.garden',
        'X-Title': 'Memex',
    }
    if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`
    }

    const response = await fetch(modelsUrl, { headers })
    if (!response.ok) {
        const body = await response.text()
        throw new Error(
            `OpenRouter models request failed with ${response.status}: ${body.slice(0, 500)}`,
        )
    }

    const payload = await response.json()
    return (payload.data ?? [])
        .filter(isOpenRouterModelsApiRecord)
        .map(mapOpenRouterModelCatalogEntry)
}

async function runPsql(sql) {
    const psql = spawn('psql', [databaseUrl, '-v', 'ON_ERROR_STOP=1', '-q'], {
        stdio: ['pipe', 'inherit', 'inherit'],
    })

    psql.stdin.end(sql)

    await new Promise((resolve, reject) => {
        psql.on('error', reject)
        psql.on('exit', (code) => {
            if (code === 0) {
                resolve()
                return
            }

            reject(new Error(`psql exited with code ${code ?? 1}`))
        })
    })
}

const models = await fetchOpenRouterModels()
if (models.length === 0) {
    throw new Error('OpenRouter returned no displayable text models')
}

const refreshedAt = new Date().toISOString()
await runPsql(createUpsertSql(models, refreshedAt))

process.stdout.write(
    `Seeded ${models.length} OpenRouter models into local openrouter_models.\n`,
)
