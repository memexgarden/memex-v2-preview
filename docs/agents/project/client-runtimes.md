# Client runtimes

How the client runtimes (web, extension, in-page runtimes, Expo and Obsidian)
follow [code architecture](../code-architecture.md). These rules are only for
Memex.

## Layout

`client/touchpoints/<runtime>/` holds only the entry files, the runtime wiring,
the route tables, the build configuration and the package files of one runtime.

Product code goes in `client/src/features/<feature>/`, also when only the web app
uses it. Product code of the Expo app goes in
`client/touchpoints/mobile/src/features/<feature>/`.

Obsidian, the SDK, the agent plugins and self-hosting keep the layout of their
packages.

## App provider and Background calls

The App's `api` holds the Background remote interfaces (`api.background`). A
Logic that calls a Background module over RPC extends `LogicWithRPC`; keep its
transport and its RPC cancellation.

Mount `FrontendAppProvider` from `@/features/core/ui/frontend-app-context` above
all DOM Logic owners. Give it the Memex App that the factories in
`client/src/features/core/live/` create one time. Start the App in browser
setup, never during SSR, and dispose it at runtime teardown. Public
compositions expose only public capabilities. For Expo native screens, use
`useNativeLogic`, `useNativeLogicInstance`, and `useNativeLogicValue` from
`~/features/core/logic/use-native-logic`, beneath `NativeLogicProvider` with
the native diagnostic logger. Expo DOM components use the frontend hook and
provider. Native ownership follows the same one-argument constructor and the
same deps-by-value contract.

## Boundaries

Classify a boundary by what it does:

- Third-party HTTP and WebSocket clients, authentication SDKs, and browser or platform capabilities belong in Services. Examples: `chrome.tabs`, Memex Auth, Realtime subscriptions, and the invocation of a cloud function.
- A `CloudFunctionService` only wraps the invocation of a cloud function. It does not replace the architecture inside the function's handler.
- A Service may transport data or change notifications, such as a Realtime Service that carries database changes, but direct database reads and writes belong in Storage.
- Filesystem access belongs in a Service when it exposes a platform capability. It belongs in Storage when it persists or loads application data.
- The web extension messaging transport implements the Background remote interfaces, and it may stay in transport or composition infrastructure. Feature code that uses raw platform messaging as a capability uses a Service.
