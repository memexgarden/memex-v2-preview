import { Effect } from "effect";
import type { HighlightProxyServiceInterface } from "../services/types";
import {
  buildProxyResourceFetchUrl,
  resolveExportResourceUrl,
  XLINK_NAMESPACE,
} from "./frame-proxy";

/** An export goes on without a resource that needs more time. */
const RESOURCE_TIME_LIMIT_MS = 30_000;

function blobToDataUrl(blob: Blob): Effect.Effect<string, Error> {
  return Effect.callback((resume) => {
    const reader = new FileReader();
    const fail = () =>
      resume(Effect.fail(new Error("Could not read proxied resource.")));
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resume(Effect.succeed(reader.result));
        return;
      }
      fail();
    };
    reader.onerror = fail;
    reader.readAsDataURL(blob);
    return Effect.sync(() => reader.abort());
  });
}

/** Gives null when the proxy refuses the resource or needs too much time. */
function fetchResource(
  resourceUrl: string,
  proxy: HighlightProxyServiceInterface,
): Effect.Effect<Blob | null, unknown> {
  return proxy.fetchResource(buildProxyResourceFetchUrl(resourceUrl)).pipe(
    Effect.timeoutOrElse({
      duration: RESOURCE_TIME_LIMIT_MS,
      orElse: () => Effect.succeed(null),
    }),
  );
}

function fetchResourceAsDataUrl(
  resourceUrl: string,
  proxy: HighlightProxyServiceInterface,
): Effect.Effect<string | null, unknown> {
  return fetchResource(resourceUrl, proxy).pipe(
    Effect.flatMap((blob) =>
      blob ? blobToDataUrl(blob) : Effect.succeed(null),
    ),
  );
}

function fetchResourceText(
  resourceUrl: string,
  proxy: HighlightProxyServiceInterface,
): Effect.Effect<string | null, unknown> {
  return fetchResource(resourceUrl, proxy).pipe(
    Effect.flatMap((blob) =>
      blob
        ? Effect.tryPromise({
            try: () => blob.text(),
            catch: (error) => error,
          })
        : Effect.succeed(null),
    ),
  );
}

function inlineResourceAttribute(params: {
  node: Element;
  attribute: string;
  baseUrl: string;
  proxy: HighlightProxyServiceInterface;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const resourceUrl = resolveExportResourceUrl(
      params.node.getAttribute(params.attribute),
      params.baseUrl,
    );
    if (!resourceUrl) {
      return;
    }
    const dataUrl = yield* fetchResourceAsDataUrl(resourceUrl, params.proxy);
    if (dataUrl) {
      params.node.setAttribute(params.attribute, dataUrl);
    } else {
      params.node.removeAttribute(params.attribute);
    }
  });
}

function getFirstSrcSetCandidate(value: string | null): string | null {
  return value?.split(",")[0]?.trim().split(/\s+/)[0] ?? null;
}

function inlineSrcSetAttribute(params: {
  node: Element;
  baseUrl: string;
  proxy: HighlightProxyServiceInterface;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const resourceUrl = resolveExportResourceUrl(
      getFirstSrcSetCandidate(params.node.getAttribute("srcset")),
      params.baseUrl,
    );
    params.node.removeAttribute("srcset");
    params.node.removeAttribute("sizes");
    if (!resourceUrl) {
      return;
    }
    const dataUrl = yield* fetchResourceAsDataUrl(resourceUrl, params.proxy);
    if (!dataUrl) {
      return;
    }
    if (params.node.localName === "source") {
      params.node.setAttribute("srcset", dataUrl);
    } else if (params.node.hasAttribute("src")) {
      params.node.setAttribute("src", dataUrl);
    } else if (params.node.hasAttribute("href")) {
      params.node.setAttribute("href", dataUrl);
    }
  });
}

function inlineCssText(
  cssText: string,
  baseUrl: string,
  proxy: HighlightProxyServiceInterface,
  depth = 0,
): Effect.Effect<string, unknown> {
  return Effect.gen(function* () {
    let output = cssText;
    if (depth < 3) {
      const imports = Array.from(
        output.matchAll(
          /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^'");\s]+))(?:\s*\))?[^;]*;/gi,
        ),
      );
      for (const match of imports) {
        const importUrl = resolveExportResourceUrl(
          match[1] ?? match[2] ?? match[3] ?? null,
          baseUrl,
        );
        if (!importUrl) {
          output = output.replace(match[0], "");
          continue;
        }
        const importedCss = (yield* fetchResourceText(importUrl, proxy)) ?? "";
        output = output.replace(
          match[0],
          yield* inlineCssText(importedCss, importUrl, proxy, depth + 1),
        );
      }
    }
    const urls = Array.from(
      output.matchAll(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*?))\s*\)/gi),
    );
    for (const match of urls) {
      const resourceUrl = resolveExportResourceUrl(
        match[1] ?? match[2] ?? match[3] ?? null,
        baseUrl,
      );
      if (!resourceUrl) {
        continue;
      }
      const dataUrl = yield* fetchResourceAsDataUrl(resourceUrl, proxy);
      output = output.replace(match[0], dataUrl ? `url("${dataUrl}")` : "none");
    }
    return output;
  });
}

function inlineStylesheetLinks(
  clone: HTMLElement,
  baseUrl: string,
  proxy: HighlightProxyServiceInterface,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const stylesheetLinks = Array.from(
      clone.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"][href]'),
    );
    for (const link of stylesheetLinks) {
      const stylesheetUrl = resolveExportResourceUrl(
        link.getAttribute("href"),
        baseUrl,
      );
      if (!stylesheetUrl) {
        continue;
      }
      const cssText = yield* fetchResourceText(stylesheetUrl, proxy);
      if (cssText == null) {
        continue;
      }
      const style = document.createElement("style");
      style.textContent = yield* inlineCssText(cssText, stylesheetUrl, proxy);
      link.replaceWith(style);
    }
  });
}

function stripRemainingCssResourceUrls(
  cssText: string,
  baseUrl: string,
): string {
  let output = cssText.replace(
    /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^'");\s]+))(?:\s*\))?[^;]*;/gi,
    (match, doubleQuotedUrl, singleQuotedUrl, bareUrl) =>
      resolveExportResourceUrl(
        doubleQuotedUrl ?? singleQuotedUrl ?? bareUrl ?? null,
        baseUrl,
      )
        ? ""
        : match,
  );
  output = output.replace(
    /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*?))\s*\)/gi,
    (match, doubleQuotedUrl, singleQuotedUrl, bareUrl) =>
      resolveExportResourceUrl(
        doubleQuotedUrl ?? singleQuotedUrl ?? bareUrl ?? null,
        baseUrl,
      )
        ? "none"
        : match,
  );
  return output;
}

function stripRemainingResourceReferences(
  clone: HTMLElement,
  baseUrl: string,
): void {
  clone
    .querySelectorAll(
      'link[href], img[src], source[src], source[srcset], image, use, video[poster], audio[src], video[src], track[src], embed[src], object[data], input[type="image"][src]',
    )
    .forEach((node) => {
      for (const attribute of ["href", "src", "srcset", "poster", "data"]) {
        if (resolveExportResourceUrl(node.getAttribute(attribute), baseUrl)) {
          node.removeAttribute(attribute);
        }
      }
      const xlinkHref = node.getAttributeNS(XLINK_NAMESPACE, "href")?.trim();
      if (
        xlinkHref != null &&
        !xlinkHref.startsWith("#") &&
        !/^data:/i.test(xlinkHref)
      ) {
        node.removeAttributeNS(XLINK_NAMESPACE, "href");
      }
    });
  clone.querySelectorAll("[style]").forEach((node) => {
    const style = node.getAttribute("style");
    if (style?.includes("url(") || style?.includes("@import")) {
      node.setAttribute("style", stripRemainingCssResourceUrls(style, baseUrl));
    }
  });
  clone.querySelectorAll("style").forEach((node) => {
    node.textContent = stripRemainingCssResourceUrls(
      node.textContent ?? "",
      baseUrl,
    );
  });
}

export function inlineCloneResourcesForCanvasExport(
  clone: HTMLElement,
  baseUrl: string,
  proxy: HighlightProxyServiceInterface,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    clone
      .querySelectorAll("script, iframe, canvas")
      .forEach((node) => node.remove());
    yield* inlineStylesheetLinks(clone, baseUrl, proxy);
    const inlineEach = (
      selector: string,
      inline: (node: Element) => Effect.Effect<void, unknown>,
    ) =>
      // Interruptible, so that one failed resource ends the others. A close of
      // the tool does not reach the resources of a started export.
      Effect.forEach(
        clone.querySelectorAll(selector),
        (node) => Effect.interruptible(inline(node)),
        { concurrency: "unbounded", discard: true },
      );
    yield* inlineEach(
      'img[src], image, source[srcset], input[type="image"][src], video[poster]',
      (node) =>
        Effect.gen(function* () {
          for (const attribute of ["src", "href", "poster"]) {
            yield* inlineResourceAttribute({ node, attribute, baseUrl, proxy });
          }
          yield* inlineSrcSetAttribute({ node, baseUrl, proxy });
          const xlinkHref = resolveExportResourceUrl(
            node.getAttributeNS(XLINK_NAMESPACE, "href"),
            baseUrl,
          );
          if (xlinkHref) {
            const dataUrl = yield* fetchResourceAsDataUrl(xlinkHref, proxy);
            if (dataUrl) {
              node.setAttributeNS(XLINK_NAMESPACE, "xlink:href", dataUrl);
            } else {
              node.removeAttributeNS(XLINK_NAMESPACE, "href");
            }
          }
        }),
    );
    yield* inlineEach("[style]", (node) =>
      Effect.gen(function* () {
        const style = node.getAttribute("style");
        if (style?.includes("url(")) {
          node.setAttribute(
            "style",
            yield* inlineCssText(style, baseUrl, proxy),
          );
        }
      }),
    );
    yield* inlineEach("style", (node) =>
      Effect.gen(function* () {
        node.textContent = yield* inlineCssText(
          node.textContent ?? "",
          baseUrl,
          proxy,
        );
      }),
    );
    stripRemainingResourceReferences(clone, baseUrl);
  });
}
