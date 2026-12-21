## Flow 1: Add content

### Shared contract

All entry-point tests in this section should use one shared fake/spy for the typed `saveContentEntity` boundary and one shared family of request assertions. Each test supplies only the expectations that are specific to its trigger, content type, and extra data such as tags or annotations.

The shared assertions should cover the final request fields required by the current save contract, including the content identity, source URL, detected content type, extracted content data, and any relationships or user-supplied data relevant to the flow. The exact field list must follow the production request type rather than being copied into a second test-only contract.

Unless an entry explicitly says otherwise, entry-point coverage should verify:

- the user action reaches the save boundary exactly once
- the request identifies the intended content and source URL
- the request contains the expected content-type-specific data available at that entry point
- optional data is included only when the flow supplies it
- the flow handles the boundary's success and failure results as the product currently specifies

### Entry-point coverage map

| ID                        | Runtime and entry point                                                       | User action                                                                                                                                                   | Required assertion at the save boundary                                                                                                                                 | Status  |
| ------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `ADD-WEB-01`              | Web app dashboard: **Add content**                                            | Open the add-content UI, provide a URL, and submit it                                                                                                         | A canonical save request is sent for the submitted URL with the content data produced by the dashboard flow                                                             | Planned |
| `ADD-WEB-02`              | Web app dashboard: search field                                               | Paste or enter a URL into the search field and use the resulting add-content path                                                                             | A canonical save request is sent for that URL; search input is translated into the same shared save contract without coupling the test to cloud-function execution      | Planned |
| `ADD-IOS-SAFARI-SHARE-01` | iOS Safari: share a Wikipedia page with Memex                                 | After signing up through the installed app, open the live Wikipedia article in Safari, tap Share, and choose the Memex share extension                        | Safari opens Memex; Memex visibly reports completion, and the authenticated user owns the persisted Wikipedia page                                                      | Planned |
| `ADD-EXT-01`              | Browser extension: save every URL-addressable content type                    | For every canonical Add URL case, open the source URL and use the default in-page Memex Save Page action; also retain the generic configured-hotkey save case | Every content-type case shows a current-run saved state and the expected item in the authenticated library; the generic hotkey path proves the reusable shortcut action | Planned |
| `ADD-EXT-02`              | Browser extension: create and reuse a tag, then open the tag picker by hotkey | On the first page create and select a new tag; on the second page select that same pre-existing tag; on a third page use the configured hotkey                | Both tagged pages are saved and retain the tag; the hotkey opens the picker on the third page and shows the current-run tag without selecting it                        | Planned |
| `ADD-EXT-03`              | Browser extension: create an annotation                                       | Save an annotation on a page/content item                                                                                                                     | The annotation is saved and its parent page/content is included or saved as the required side effect                                                                    | Planned |
| `ADD-SITE-IG-01`          | Browser extension on Instagram                                                | Use the Memex save action associated with Instagram's like/bookmark/reshare action area                                                                       | The intended Instagram content is sent with the correct Instagram-specific identity and extracted data                                                                  | Planned |
| `ADD-SITE-LI-01`          | Browser extension on LinkedIn                                                 | Save a post through its drop-down menu                                                                                                                        | The intended LinkedIn post is sent with the correct LinkedIn-specific identity and extracted data                                                                       | Planned |
| `ADD-SITE-YT-01`          | Browser extension on YouTube                                                  | Use the Memex action bar below the video to save it                                                                                                           | The intended YouTube video is sent with the correct video identity and extracted data                                                                                   | Planned |
| `ADD-SITE-X-01`           | Browser extension on X                                                        | Use the Memex save action associated with the post's like/bookmark/retweet action area                                                                        | The intended X post is sent with the correct post identity and extracted data                                                                                           | Planned |
| `ADD-SITE-REDDIT-01`      | Browser extension on Reddit                                                   | Use the Memex save action injected into an individual Reddit post                                                                                             | The intended Reddit post reaches the saved state and is visible in the authenticated library                                                                            | Planned |

### X and Instagram interaction-setting matrix

The X and Instagram integration settings are part of the add-content trigger contract. A native site interaction should produce a Memex save side effect only when its corresponding value is present in that account's `enabledSaveTypes` setting. The setting gates the Memex handler; it must not cancel, double-trigger, or otherwise change the site's native like/bookmark/repost/share action.

Use the production trigger registries as the exhaustive source of cases so newly added interaction types cannot ship without both enabled and disabled coverage. Tests must import or otherwise enumerate the production registry instead of copying these values into a hard-coded test-only list:

- X/Twitter: every value in `SPECIAL_TAG_TYPES` — currently `like`, `retweet`, and `bookmark`
- Instagram: every value in `INSTAGRAM_SAVE_TYPES` — currently `like`, `repost`, `share`, and `save` (the native bookmark/save action)

| ID                       | Site and production action | Enabled assertion                                                                                                                                                                | Disabled assertion                                                                                                                                            | Status  |
| ------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `ADD-SITE-X-LIKE-01`     | X `like`                   | Clicking a real fixture post's like control resolves that post URL and calls the X interaction save boundary exactly once with `saveType: 'like'` and the intended post identity | The native click still occurs, but there is no Memex save request, success notification, tag/special-tag mutation, duplicate save, or other Memex side effect | Planned |
| `ADD-SITE-X-RETWEET-01`  | X `retweet`                | Clicking the retweet/repost control resolves the intended post and calls the X interaction save boundary exactly once with `saveType: 'retweet'` and the intended post identity  | The native click still occurs, but there is no Memex save request, success notification, tag/special-tag mutation, duplicate save, or other Memex side effect | Planned |
| `ADD-SITE-X-BOOKMARK-01` | X `bookmark`               | Clicking the bookmark control resolves the intended post and calls the X interaction save boundary exactly once with `saveType: 'bookmark'` and the intended post identity       | The native click still occurs, but there is no Memex save request, success notification, tag/special-tag mutation, duplicate save, or other Memex side effect | Planned |
| `ADD-SITE-IG-LIKE-01`    | Instagram `like`           | Clicking like on a post/reel resolves its canonical Instagram URL and saves once with `saveType: 'like'`                                                                         | The native click still occurs and Memex performs no save-related side effect                                                                                  | Planned |
| `ADD-SITE-IG-REPOST-01`  | Instagram `repost`         | Clicking the repost/reshare action resolves the intended item and saves once with `saveType: 'repost'`                                                                           | The native click still occurs and Memex performs no save-related side effect                                                                                  | Planned |
| `ADD-SITE-IG-SHARE-01`   | Instagram `share`          | Clicking the share action resolves the intended item and saves once with `saveType: 'share'`                                                                                     | The native click still occurs and Memex performs no save-related side effect                                                                                  | Planned |
| `ADD-SITE-IG-SAVE-01`    | Instagram `save`/bookmark  | Clicking the native save/bookmark action resolves the intended item and saves once with `saveType: 'save'`                                                                       | The native click still occurs and Memex performs no save-related side effect                                                                                  | Planned |

For every row, test the content-script extraction boundary separately from the settings gate:

1. a production-shaped host-page fixture maps the clicked accessible action label and nearest post/reel container to the exact `{ url, saveType }` interaction event
2. the X/Instagram interaction logic reads the current persisted setting and either calls the page-interaction save boundary or returns without calling it
3. the allowed path tests save success and failure notifications independently from the canonical save/storage pipeline

Also cover these combinations:

- all actions enabled, all actions disabled, each action enabled alone, and each action disabled while all siblings remain enabled
- a setting changed while X/Instagram tabs are already open; the very next click follows the new persisted value without requiring reload
- duplicate and unknown stored values are normalized through the production settings hydrator and cannot cause duplicate saves or enable an unknown action
- multiple posts in a feed and nested SVG/button targets always resolve the clicked post, never the first or previously clicked post
- repeated DOM mutation/listener initialization still produces one interaction event and one save at most
- a settings lookup or save failure follows the explicit error contract and never silently fails open by saving a disabled action
- X onboarding interaction tracking is asserted separately from saving because the onboarding event may be emitted before the save-type gate; disabled saving must not be mistaken for absence of the onboarding event

Cross-reference these scenarios with `SET-ACTION-*` below: the add-content rows own host-page detection and the positive/negative save boundary, while the settings rows own control persistence, propagation, and the immediate change in behavior.

### Save-function coverage

Test `save-content-entity` separately through direct backend-handler invocation against the real test database and storage services. Build this layer around representative request fixtures that can also describe the requests expected from the entry-point layer without making UI tests execute the backend.

The backend coverage for this flow must include:

- saving a regular page or content entity from the canonical request
- saving content with a tag supplied by the caller
- saving an annotation together with the required parent page/content side effect
- accepting the content-type-specific requests produced for Instagram, LinkedIn, YouTube, and X
- returning the success and failure result shapes consumed by entry-point flows

Backend assertions should cover the observable processing and persistence contract of the function. UI state, DOM behavior, and site-control placement belong only to the entry-point layer.

#### Real-fixture policy

Every persisted content type must have at least one fixture captured from the real input used by its production ingestion path. Depending on the content type, that may be a real API response, webpage response or extracted page payload, feed document, uploaded file, media object, browser capture, or user-created request. Do not use an invented synthetic-only fixture when a real capture is feasible.

Normal test runs should replay the captured external input through the same service boundary used in production. They should not depend on a live third-party API or mutable webpage. The persistence boundary must not be mocked: the test must execute the real storage operations against the isolated test database and object storage where applicable.

Each fixture must record:

- the upstream source kind and source URL or endpoint when one exists
- the capture date
- the production adapter or extraction path that consumed it
- any sanitization or redaction applied before committing it
- the expected content type and stable identity derived from it

Sanitize credentials, session data, private user data, and unstable tracking fields. Preserve the exact structural shape and all fields needed by the production parser.

#### Exhaustive persisted content-type matrix

The canonical source of truth is `PERSISTED_CONTENT_ENTITY_TYPES` in `common/src/features/page-interactions/content-entity-types.ts`. The coverage suite must enumerate that constant and fail if any value lacks a registered real fixture and storage scenario. This table is the human-readable coverage inventory, not a second type registry.

| Matrix ID                          | Content type          | Required real fixture source                                                            | Required type-specific storage proof                                                            | Status  |
| ---------------------------------- | --------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------- |
| `add-content-web`                  | `web`                 | Fetched webpage response and extracted metadata from a real URL                         | Page identity, URL, base metadata, user-library link, and applicable references persist         | Planned |
| `add-content-substack`             | `substack`            | Real Substack article response or extracted payload consumed by production              | Article identity and Substack-specific metadata persist                                         | Planned |
| `add-content-pdf`                  | `pdf`                 | Real PDF bytes plus the metadata/request produced by ingestion                          | Entity metadata and any stored PDF object or object reference persist                           | Planned |
| `add-content-youtube`              | `youtube`             | Real YouTube upstream response or page payload consumed by production                   | Video identity and video-specific metadata persist                                              | Planned |
| `add-content-youtube-shorts`       | `youtubeShorts`       | Real YouTube Shorts upstream response or page payload                                   | Short identity and Shorts-specific metadata persist without being collapsed into the wrong type | Planned |
| `add-content-twitter`              | `twitter`             | Real X/Twitter API or webpage payload consumed by production                            | Post identity, author/content metadata, and relationships persist                               | Planned |
| `add-content-instagram`            | `instagram`           | Real Instagram API or webpage payload consumed by production                            | Post identity and Instagram-specific metadata persist                                           | Planned |
| `add-content-instagram-profile`    | `instagramProfile`    | Real Instagram profile response or extracted payload                                    | Profile identity and profile metadata persist                                                   | Planned |
| `add-content-tiktok`               | `tiktok`              | Real TikTok API or webpage payload consumed by production                               | Video/post identity and TikTok-specific metadata persist                                        | Planned |
| `add-content-facebook`             | `facebook`            | Real Facebook API or webpage payload consumed by production                             | Post identity, author/content metadata, and relationships persist                               | Planned |
| `add-content-linkedin`             | `linkedin`            | Real LinkedIn post response or extracted payload                                        | Post identity and LinkedIn-specific metadata persist                                            | Planned |
| `add-content-linkedin-profile`     | `linkedinProfile`     | Real LinkedIn profile response or extracted payload                                     | Profile identity and profile metadata persist                                                   | Planned |
| `add-content-linkedin-company`     | `linkedinCompany`     | Real LinkedIn company response or extracted payload                                     | Company identity, canonical URL, and available public company metadata persist                  | Planned |
| `add-content-pinterest`            | `pinterest`           | Real Pinterest API or webpage payload consumed by production                            | Pin identity and Pinterest-specific metadata persist                                            | Planned |
| `add-content-reddit`               | `reddit`              | Real Reddit API or webpage payload consumed by production                               | Post identity, community/author metadata, and relationships persist                             | Planned |
| `add-content-chatgpt`              | `chatgpt`             | Real ChatGPT export, shared-page response, or browser extraction consumed by production | Conversation identity, messages/metadata, and applicable relationships persist                  | Planned |
| `add-content-claude`               | `claude`              | Real Claude export, shared-page response, or browser extraction consumed by production  | Conversation identity, messages/metadata, and applicable relationships persist                  | Planned |
| `add-content-annotation`           | `annotation`          | Real production-shaped annotation request tied to a real parent-content fixture         | Annotation metadata and its reference to the parent content persist                             | Planned |
| `add-content-image`                | `image`               | Real image bytes or remote image response with production metadata                      | Entity metadata and the stored object or stable remote-object reference persist                 | Planned |
| `add-content-transcribed-media`    | `transcribedMedia`    | Real media input plus a captured response from the production transcription path        | Media metadata, transcript-related data, and stored-object relationships persist                | Planned |
| `add-content-selector`             | `selector`            | Real selector payload captured from an annotation flow                                  | Selector data and its parent/reference relationships persist without loss                       | Planned |
| `add-content-chat-thread`          | `chatThread`          | Real production-shaped chat thread created through the app flow                         | Thread identity, thread metadata, and relevant content relationships persist                    | Planned |
| `add-content-twitter-profile`      | `twitterProfile`      | Real X/Twitter profile API or webpage payload                                           | Profile identity and profile metadata persist                                                   | Planned |
| `add-content-subreddit`            | `subreddit`           | Real Reddit community API or webpage payload                                            | Community identity and subreddit metadata persist                                               | Planned |
| `add-content-youtube-channel`      | `youtubeChannel`      | Real YouTube channel upstream response or page payload                                  | Channel identity and channel metadata persist                                                   | Planned |
| `add-content-book`                 | `book`                | Real catalog/API, webpage, or import payload consumed by the book ingestion path        | Book identity and bibliographic metadata persist                                                | Planned |
| `add-content-audiobook`            | `audiobook`           | Real catalog/API, webpage, or import payload consumed by the audiobook ingestion path   | Audiobook identity, bibliographic/media metadata, and applicable relationships persist          | Planned |
| `add-content-substack-publication` | `substackPublication` | Real Substack publication response or extracted payload consumed by production          | Publication identity and publication-specific metadata persist without collapsing to an article | Planned |

#### Storage assertions required for every content type

For each row in the matrix, assert the applicable persisted state rather than only the function result or a mocked method call:

- the `content_entities` row exists with the expected type, stable identity, source, and normalized metadata
- the saving user's `user_content_entities` row exists and links to the correct entity
- `user_content_entity_references` rows exist and point to the correct entities when the fixture contains references or parent-child relationships
- stored objects exist with the expected metadata and ownership links for binary or uploaded content
- create and update operations preserve identity and update only the intended fields
- repeated saves do not create unintended duplicate content or relationship rows
- shared content supports first-saver and second-saver behavior without duplicating the shared entity
- derived storage owned by the tested flow, such as search data, embeddings, transcript artifacts, or indexes, exists and refers to the correct entity
- failure paths do not leave partial rows, objects, or relationships behind when the operation is expected to be atomic

The scenario registry should declare which assertions apply to each type. An explicit `notApplicable` reason is required for any common persistence surface that a type does not use; silently skipping an assertion is not acceptable.

#### Fixture lifecycle

- Keep fixture capture or refresh tooling separate from deterministic test execution.
- Validate every fixture through the production parser before accepting it into the corpus.
- Review and refresh a fixture when the upstream parser or service contract changes.
- Keep at least one small representative fixture per type; add variants only for materially different production shapes.
- Preserve fixture provenance when payloads are minimized so the remaining fields can still be traced to a real capture.
- Never refresh committed fixtures automatically during a normal test run.

### Shared test infrastructure to extract

When this flow is implemented, centralize these pieces instead of rebuilding them in every suite:

- a fake/spy for the typed `saveContentEntity` application boundary
- builders for canonical save requests and content-type-specific variants
- builders for tagged-content and annotation-with-parent requests
- reusable assertions for the final request sent to the save boundary
- direct-invocation fixtures for `save-content-entity`
- a content-type scenario registry keyed exhaustively by `PERSISTED_CONTENT_ENTITY_TYPES`
- real-input fixture loaders with provenance metadata and production-service replay adapters
- shared database, relationship, object-storage, deduplication, and atomic-failure assertions

The shared request builders should derive from production types. They should not hide which fields are essential to a particular entry point.
