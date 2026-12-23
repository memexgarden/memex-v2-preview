import { createFunctionHandler } from "../_shared/wrapper.ts";

let handlerPromise: Promise<ReturnType<typeof createFunctionHandler>> | null =
  null;

async function getHandler() {
  if (!handlerPromise) {
    handlerPromise = (async () => {
      const { indexContent, indexContentOptions } =
        await import("~/features/search/handlers/index-content.ts");

      // Nothing calls this alias as a user, so it has no user route.
      return createFunctionHandler(
        { ...indexContentOptions, requiresAuth: false },
        indexContent,
      );
    })();
  }

  return handlerPromise;
}

export default async (request: Request) => {
  const handler = await getHandler();
  return handler(request);
};
