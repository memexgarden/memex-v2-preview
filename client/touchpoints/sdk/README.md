# memex-sdk

TypeScript SDK for the public Memex REST API.

## Beta

`memex-sdk` is currently in beta. The SDK surface and API response shapes will likely change as the Memex API evolves.

Always treat the hosted API docs as the source of truth:

- https://docs.memex.garden
- https://docs.memex.garden/general/available-endpoints
- https://docs.memex.garden/general/response-shape
- https://docs.memex.garden/general/sdk

## Install

```bash
pnpm add memex-sdk
```

## Usage

```ts
import { MemexClient } from "memex-sdk";

const client = new MemexClient({
  apiKey: process.env.MEMEX_API_KEY,
});

const result = await client.search({
  query: "vector databases",
  limit: 5,
});
```

## Cancel a request

Pass a separate `AbortSignal` to each search or list request that you want
to cancel independently. This works with `search`, `searchContent`,
`getAvailablePlans` and `getAvailableTagNames`.

```ts
const controller = new AbortController();
const pending = client.getAvailableTagNames({ signal: controller.signal });
controller.abort();
try {
  await pending;
} catch (error) {
  if (error !== controller.signal.reason) throw error;
}
```

The Promise rejects with the signal's reason. A custom `fetch` must honor
`init.signal` through the response body read to stop network activity.
The SDK stops waiting even if the host ignores the signal.

Save, note and signup requests ignore `signal`. The Promise reports the
command's result even if the caller passes an aborted signal or aborts
while the request runs.

## Auth

For REST requests, Memex accepts:

- API keys as `X-Api-Key: <apiKey>`
- OAuth access tokens as `Authorization: Bearer <token>`

For agent signup, use `x-agent-service-token` with `agentCreateUser`.

## Included methods

- `search`
- `searchContent`
- `saveContentEntity`
- `saveContentByUrl`
- `addNoteToContent`
- `getAvailablePlans`
- `getAvailableTagNames`
- `agentCreateUser`

Use `saveContentEntity` for structured saves. Use `saveContentByUrl` when you have a flat URL payload.
