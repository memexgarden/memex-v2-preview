import { glob, readFile } from "node:fs/promises";
import path from "node:path";

export const COMPILED_FOLDER = "./functions/_shared/compiled";

export function compiledEntrypoint(name, local = false) {
  return `${COMPILED_FOLDER}/${name}/${local ? "local" : "index"}.mjs`;
}

export function routeEntrypoint(name) {
  return `${COMPILED_FOLDER}/${name}/entry.ts`;
}

// Each feature lists the handlers it serves as cloud functions in its
// function-routes.json, with sources relative to the feature folder. The
// result keys the routes by function name, with sources relative to src.
export async function readFunctionRoutes(serverSrc) {
  const routes = {};
  const files = glob("features/*/function-routes.json", { cwd: serverSrc });
  for await (const file of files) {
    const feature = path.basename(path.dirname(file));
    const featureRoutes = JSON.parse(
      await readFile(path.join(serverSrc, file), "utf8"),
    );
    for (const [name, route] of Object.entries(featureRoutes)) {
      if (Object.hasOwn(routes, name))
        throw new Error(`More than one function-routes.json has "${name}".`);
      routes[name] = {
        ...route,
        source: `features/${feature}/${route.source}`,
      };
    }
  }
  return routes;
}

// The module that serves a route. A lazy route loads its handler module on
// the first request, not at cold start.
export function routeEntrySource({ source, handler, options, lazy }) {
  const wrapper = 'import { createFunctionHandler } from "../../wrapper.ts";\n';
  const module = JSON.stringify(`~/${source}`);
  if (!lazy) {
    return `${wrapper}import { ${handler}, ${options} } from ${module};

export default createFunctionHandler(${options}, ${handler});
`;
  }
  return `${wrapper}
let handlerPromise: Promise<ReturnType<typeof createFunctionHandler>> | null =
  null;

async function getHandler() {
  if (!handlerPromise) {
    handlerPromise = (async () => {
      const { ${handler}, ${options} } = await import(${module});
      return createFunctionHandler(${options}, ${handler});
    })();
  }
  return handlerPromise;
}

export default async (request: Request) => {
  const handler = await getHandler();
  return handler(request);
};
`;
}
