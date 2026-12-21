import { expect, test } from 'vitest'
import {
    createExternalHttpReplay,
    type ExternalHttpCapture,
} from '../../../../../server/src/features/core/tests/external-http-replay'

function exchange(): ExternalHttpCapture {
    return {
        provenance: {
            source: 'synthetic replay-helper contract case, not provider evidence',
            provider: 'provider.example.test',
            capturedAt: '2026-11-22T00:00:00Z',
            redactions: ['request.headers.authorization'],
        },
        request: {
            method: 'POST',
            url: 'https://provider.example.test/messages',
            headers: {
                authorization: '[REDACTED]',
                'content-type': 'application/json',
            },
            body: '{"input":"note"}',
        },
        outcome: {
            type: 'response',
            status: 200,
            headers: { 'content-type': 'application/json' },
            body: '{"content":[{"text":"note"}]}',
        },
    }
}

function send(
    replay: ReturnType<typeof createExternalHttpReplay>,
    input = 'note',
) {
    return replay.fetch('https://provider.example.test/messages', {
        method: 'POST',
        headers: {
            authorization: 'test-only-placeholder',
            'content-type': 'application/json',
        },
        body: JSON.stringify({ input }),
    })
}

test('returns the raw captured response body without a network call', async () => {
    const replay = createExternalHttpReplay([exchange()])
    const response = await send(replay)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ content: [{ text: 'note' }] })
    expect(() => replay.assertExhausted()).not.toThrow()
})

test('preserves sanitized response headers for the real adapter', async () => {
    const capture = exchange()
    capture.provenance.redactions = [
        ...capture.provenance.redactions,
        'response.headers.set-cookie',
    ]
    if (capture.outcome.type === 'response') {
        capture.outcome.headers['set-cookie'] = '[REDACTED]'
    }
    const replay = createExternalHttpReplay([capture])
    const response = await send(replay)
    expect(response.headers.get('set-cookie')).toBe('[REDACTED]')
    replay.assertExhausted()
})

test('retains mismatches even when a caller catches the transport failure', async () => {
    const replay = createExternalHttpReplay([exchange()])

    await expect(send(replay, 'unexpected')).rejects.toThrow(
        'does not match capture 1',
    )
    expect(() => replay.assertExhausted()).toThrow('does not match capture 1')
    await expect(send(replay)).rejects.toThrow('does not match capture 1')
})

test('rejects a missing capture and an unused exchange', async () => {
    expect(() => createExternalHttpReplay([])).toThrow(
        'requires at least one capture',
    )
    const replay = createExternalHttpReplay([exchange()])
    expect(() => replay.assertExhausted()).toThrow('0/1 consumed')
    await send(replay)
    await expect(send(replay)).rejects.toThrow('captures exhausted')
    expect(() => replay.assertExhausted()).toThrow('captures exhausted')
})

test('requires the recorded method, URL, headers, body, and exchange order', async () => {
    for (const change of [
        { method: 'PUT' },
        { url: 'https://provider.example.test/other' },
        { headers: { 'content-type': 'text/plain' } },
        { body: '{"input":"other"}' },
    ]) {
        const capture = exchange()
        capture.request = { ...capture.request, ...change }
        const replay = createExternalHttpReplay([capture])
        await expect(send(replay)).rejects.toThrow('does not match capture')
    }
    const first = exchange()
    first.request.body = '{"input":"first"}'
    const replay = createExternalHttpReplay([first, exchange()])
    await expect(send(replay)).rejects.toThrow('does not match capture 1')
})

test('rejects invalid provenance and unredacted credentials before replay', () => {
    const withoutSource = exchange()
    withoutSource.provenance.source = ''
    expect(() => createExternalHttpReplay([withoutSource])).toThrow(
        'provenance',
    )

    const withoutTime = exchange()
    withoutTime.provenance.capturedAt = 'invalid'
    expect(() => createExternalHttpReplay([withoutTime])).toThrow('provenance')

    const header = exchange()
    header.request.headers.authorization = 'unredacted-placeholder'
    expect(() => createExternalHttpReplay([header])).toThrow(
        'credential header',
    )

    const missingRedaction = exchange()
    missingRedaction.provenance.redactions = []
    expect(() => createExternalHttpReplay([missingRedaction])).toThrow(
        'credential header',
    )

    const query = exchange()
    query.request.url += '?api_key=unredacted-placeholder'
    expect(() => createExternalHttpReplay([query])).toThrow('credentials')

    const cookie = exchange()
    if (cookie.outcome.type === 'response') {
        cookie.outcome.headers['set-cookie'] = 'session=unredacted-placeholder'
    }
    expect(() => createExternalHttpReplay([cookie])).toThrow(
        'credential header',
    )
})

test('replays recorded network failure without converting it to live success', async () => {
    const capture = exchange()
    capture.outcome = {
        type: 'network-error',
        message: 'Recorded connection failure',
    }
    const replay = createExternalHttpReplay([capture])

    await expect(send(replay)).rejects.toThrow('Recorded connection failure')
    expect(() => replay.assertExhausted()).not.toThrow()
})

test('rejects missing request and response fields instead of applying HTTP defaults', () => {
    const request = exchange()
    Object.assign(request.request, { method: undefined })
    expect(() => createExternalHttpReplay([request])).toThrow(
        'valid raw request',
    )

    const response = exchange()
    Object.assign(response.outcome, { status: undefined })
    expect(() => createExternalHttpReplay([response])).toThrow(
        'valid raw response',
    )
})

test('returns malformed captured data unchanged for the real parser to reject', async () => {
    const capture = exchange()
    if (capture.outcome.type === 'response') {
        capture.outcome.body = 'not json'
    }
    const replay = createExternalHttpReplay([capture])
    const response = await send(replay)

    await expect(response.json()).rejects.toBeInstanceOf(SyntaxError)
    replay.assertExhausted()
})
