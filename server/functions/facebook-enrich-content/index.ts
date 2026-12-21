import {
    enrichFacebookContent,
    enrichFacebookContentOptions,
} from '../_shared/vendored/server-src/features/facebook/functions/enrich-facebook-content.ts'
import { createFunctionHandler } from '../_shared/wrapper.ts'

const handler = createFunctionHandler(
    enrichFacebookContentOptions,
    enrichFacebookContent,
)

Deno.serve(handler)
