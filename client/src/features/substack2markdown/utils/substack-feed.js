import { XMLParser } from "fast-xml-parser";
import { toArray } from "./to-array.js";
import { normalizeArtifactUrl, parseUrl } from "./substack-urls.js";

function xmlText(value) {
  if (typeof value === "string") return value.trim();
  if (value == null) return "";
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  if (typeof value === "object") {
    const cdata = value["#cdata"];
    if (typeof cdata === "string") return cdata.trim();
    const text = value["#text"];
    if (typeof text === "string") return text.trim();
  }
  return "";
}

function normalizeDateText(value) {
  const text = xmlText(value);
  if (!text) return "";
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? text : parsed.toISOString();
}

export function parseFeedItems(xml) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "",
    textNodeName: "#text",
  });
  const parsed = parser.parse(xml);
  const channel = parsed?.rss?.channel;
  const atomFeed = parsed?.feed;
  const rssItems = toArray(channel?.item);
  const atomItems = toArray(atomFeed?.entry);
  const items = rssItems.length > 0 ? rssItems : atomItems;

  return {
    parsed,
    publicationTitle: xmlText(channel?.title ?? atomFeed?.title),
    generator: xmlText(channel?.generator ?? atomFeed?.generator),
    items: items.flatMap((item) => {
      const atomLink = toArray(item.link).find((link) => {
        if (typeof link === "string") return link.startsWith("http");
        return link?.href && (!link.rel || link.rel === "alternate");
      });
      const link =
        xmlText(item.link) ||
        (typeof atomLink === "string" ? atomLink : atomLink?.href) ||
        "";
      if (!link) return [];
      const authorCandidate = toArray(item.author)[0];
      const author =
        xmlText(item["dc:creator"]) ||
        xmlText(authorCandidate?.name) ||
        xmlText(authorCandidate) ||
        "";
      return [
        {
          url: normalizeArtifactUrl(link, link),
          title: xmlText(item.title),
          description: xmlText(
            item.description ?? item.summary ?? item.subtitle,
          ),
          publishedText: normalizeDateText(
            item.pubDate ?? item.published ?? item.updated,
          ),
          author,
          externalId: xmlText(item.guid ?? item.id),
          raw: item,
        },
      ];
    }),
  };
}

export function looksLikeSubstackFeed(xml, rootUrl, parsedFeed) {
  const lowerXml = xml.toLowerCase();
  if (
    lowerXml.includes("substack") ||
    lowerXml.includes("substackcdn.com") ||
    lowerXml.includes("substack.com")
  ) {
    return true;
  }

  const root = new URL(rootUrl);
  return parsedFeed.items.some((item) => {
    const parsed = parseUrl(item.url);
    return (
      parsed &&
      parsed.hostname === root.hostname &&
      parsed.pathname.split("/").includes("p")
    );
  });
}
