import type { HighlightProxyServiceInterface } from "../services/highlight-proxy";
import {
  buildProxyResourceFetchUrl,
  resolveExportResourceUrl,
  XLINK_NAMESPACE,
} from "./frame-proxy";

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
        return;
      }
      reject(new Error("Could not read proxied resource."));
    };
    reader.onerror = () =>
      reject(new Error("Could not read proxied resource."));
    reader.readAsDataURL(blob);
  });
}

async function fetchResourceAsDataUrl(
  resourceUrl: string,
  proxy: HighlightProxyServiceInterface,
): Promise<string | null> {
  const response = await proxy.fetchResource(
    buildProxyResourceFetchUrl(resourceUrl),
  );
  if (!response.ok) {
    return null;
  }
  return blobToDataUrl(await response.blob());
}

async function fetchResourceText(
  resourceUrl: string,
  proxy: HighlightProxyServiceInterface,
): Promise<string | null> {
  const response = await proxy.fetchResource(
    buildProxyResourceFetchUrl(resourceUrl),
  );
  if (!response.ok) {
    return null;
  }
  return response.text();
}

async function inlineResourceAttribute(params: {
  node: Element;
  attribute: string;
  baseUrl: string;
  proxy: HighlightProxyServiceInterface;
}): Promise<void> {
  const resourceUrl = resolveExportResourceUrl(
    params.node.getAttribute(params.attribute),
    params.baseUrl,
  );
  if (!resourceUrl) {
    return;
  }
  const dataUrl = await fetchResourceAsDataUrl(resourceUrl, params.proxy);
  if (dataUrl) {
    params.node.setAttribute(params.attribute, dataUrl);
  } else {
    params.node.removeAttribute(params.attribute);
  }
}

function getFirstSrcSetCandidate(value: string | null): string | null {
  return value?.split(",")[0]?.trim().split(/\s+/)[0] ?? null;
}

async function inlineSrcSetAttribute(params: {
  node: Element;
  baseUrl: string;
  proxy: HighlightProxyServiceInterface;
}): Promise<void> {
  const resourceUrl = resolveExportResourceUrl(
    getFirstSrcSetCandidate(params.node.getAttribute("srcset")),
    params.baseUrl,
  );
  params.node.removeAttribute("srcset");
  params.node.removeAttribute("sizes");
  if (!resourceUrl) {
    return;
  }
  const dataUrl = await fetchResourceAsDataUrl(resourceUrl, params.proxy);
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
}

async function inlineCssText(
  cssText: string,
  baseUrl: string,
  proxy: HighlightProxyServiceInterface,
  depth = 0,
): Promise<string> {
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
      const importedCss = (await fetchResourceText(importUrl, proxy)) ?? "";
      output = output.replace(
        match[0],
        await inlineCssText(importedCss, importUrl, proxy, depth + 1),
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
    const dataUrl = await fetchResourceAsDataUrl(resourceUrl, proxy);
    output = output.replace(match[0], dataUrl ? `url("${dataUrl}")` : "none");
  }
  return output;
}

async function inlineStylesheetLinks(
  clone: HTMLElement,
  baseUrl: string,
  proxy: HighlightProxyServiceInterface,
): Promise<void> {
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
    const cssText = await fetchResourceText(stylesheetUrl, proxy);
    if (cssText == null) {
      continue;
    }
    const style = document.createElement("style");
    style.textContent = await inlineCssText(cssText, stylesheetUrl, proxy);
    link.replaceWith(style);
  }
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

export function stripRemainingResourceReferences(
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

export async function inlineCloneResourcesForCanvasExport(
  clone: HTMLElement,
  baseUrl: string,
  proxy: HighlightProxyServiceInterface,
): Promise<void> {
  clone
    .querySelectorAll("script, iframe, canvas")
    .forEach((node) => node.remove());
  await inlineStylesheetLinks(clone, baseUrl, proxy);
  await Promise.all(
    Array.from(
      clone.querySelectorAll(
        'img[src], image, source[srcset], input[type="image"][src], video[poster]',
      ),
    ).map(async (node) => {
      await inlineResourceAttribute({
        node,
        attribute: "src",
        baseUrl,
        proxy,
      });
      await inlineResourceAttribute({
        node,
        attribute: "href",
        baseUrl,
        proxy,
      });
      await inlineResourceAttribute({
        node,
        attribute: "poster",
        baseUrl,
        proxy,
      });
      await inlineSrcSetAttribute({
        node,
        baseUrl,
        proxy,
      });
      const xlinkHref = resolveExportResourceUrl(
        node.getAttributeNS(XLINK_NAMESPACE, "href"),
        baseUrl,
      );
      if (xlinkHref) {
        const dataUrl = await fetchResourceAsDataUrl(xlinkHref, proxy);
        if (dataUrl) {
          node.setAttributeNS(XLINK_NAMESPACE, "xlink:href", dataUrl);
        } else {
          node.removeAttributeNS(XLINK_NAMESPACE, "href");
        }
      }
    }),
  );
  await Promise.all(
    Array.from(clone.querySelectorAll("[style]")).map(async (node) => {
      const style = node.getAttribute("style");
      if (style?.includes("url(")) {
        node.setAttribute("style", await inlineCssText(style, baseUrl, proxy));
      }
    }),
  );
  await Promise.all(
    Array.from(clone.querySelectorAll("style")).map(async (node) => {
      node.textContent = await inlineCssText(
        node.textContent ?? "",
        baseUrl,
        proxy,
      );
    }),
  );
  stripRemainingResourceReferences(clone, baseUrl);
}
