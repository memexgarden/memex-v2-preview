# Image Support Agent Notes

This feature owns UI image resolution. The feature `images` owns uploads and
background image caching.

## Required Contract

- UI image elements must render only `data:` or `blob:` URLs directly.
- Every other image URL is a resolver candidate and must go through
  `bgModules.imageSupport.fetchImage` via
  `ui/use-resolved-image-candidate.ts` or `ui/resolved-image.tsx`.
- The background image logic can reject a request with a recent fetch failure
  before it checks IndexedDB. For a new fetch, it checks the IndexedDB cache
  before it fetches from the cloud or original source. It updates the cache
  and returns bytes for a render-safe `data:` URL.
- Do not add UI-side caches that bypass the background IndexedDB cache as the
  first lookup layer. UI-level in-flight request de-duplication is acceptable.
- Do not expand `isDirectUiSafeImageUrl` to include HTTP(S), Memex
  public-image, storage object, same-origin, extension asset, favicon, avatar,
  thumbnail, cover, or social image URLs.
- If a new image source is legitimate but currently rejected, update the
  background-fetchable classification narrowly and add tests in this feature.

See `docs/for-agents-internal/writing-presentational-ui.mdx` for the UI usage
rules.
