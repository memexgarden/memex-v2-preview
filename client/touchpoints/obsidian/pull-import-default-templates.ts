import {
  OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITION_BY_TYPE,
  type ObsidianImportContentType,
  type TemplatePlaceholderDefinition,
} from "./pull-import-definitions";

export function buildDefaultTemplate(
  contentType: ObsidianImportContentType,
): string {
  return buildContentFirstDefaultTemplate(contentType);
}

export function getGeneratedDefaultTemplatesToUpgrade(
  contentType: ObsidianImportContentType,
): string[] {
  const templates = [buildLegacyDefaultTemplate(contentType).trim()];

  return [...new Set(templates)];
}

function buildContentFirstDefaultTemplate(
  contentType: ObsidianImportContentType,
): string {
  switch (contentType) {
    case "web":
    case "substack":
    case "chatgpt":
    case "claude":
      return buildTemplate([
        "# {{title}}",
        "",
        "Source: {{url}}",
        "Author: {{author}}",
        "Published: {{published}}",
        "Tags: {{tags}}",
        "",
        "## Summary",
        "",
        "{{summary}}",
        "",
        "## Description",
        "",
        "{{description}}",
      ]);
    case "pdf":
      return buildTemplate([
        "# {{title}}",
        "",
        "Source: {{url}}",
        "Authors: {{authors}}",
        "Published: {{published}}",
        "Pages: {{page_count}}",
        "Tags: {{tags}}",
        "",
        "## Abstract",
        "",
        "{{abstract}}",
        "",
        "## Known Sources",
        "",
        "{{source_urls}}",
      ]);
    case "youtube":
    case "youtubeShorts":
      return buildTemplate([
        "# {{title}}",
        "",
        "Source: {{url}}",
        "Channel: {{channel_title}}",
        "Published: {{published}}",
        "Tags: {{tags}}",
        "",
        "## Summary",
        "",
        "{{summary}}",
        "",
        "## Description",
        "",
        "{{description}}",
      ]);
    case "twitter":
      return buildTemplate([
        "# {{author_name}}",
        "",
        "Source: {{url}}",
        "Author: {{author_name}} {{author_handle}}",
        "Published: {{published}}",
        "Tags: {{tags}}",
        "",
        "## Post",
        "",
        "{{text}}",
        "",
        "## Quoted Post",
        "",
        "{{quote_tweet}}",
      ]);
    case "instagram":
    case "pinterest":
      return buildTemplate([
        "# {{title}}",
        "",
        "Source: {{url}}",
        "Author: {{author_name}} {{author_handle}}",
        "Published: {{published}}",
        "Tags: {{tags}}",
        "",
        "## Text",
        "",
        "{{text}}",
        "",
        "## Description",
        "",
        "{{description}}",
      ]);
    case "tiktok":
      return buildTemplate([
        "# {{author.nickname}}",
        "",
        "Source: {{url}}",
        "Author: {{author.nickname}} {{author.uniqueId}}",
        "Published: {{published}}",
        "Tags: {{tags}}",
        "",
        "## Description",
        "",
        "{{description}}",
      ]);
    case "facebook":
      return buildTemplate([
        "# {{author_name}}",
        "",
        "Source: {{url}}",
        "Author: {{author_name}} {{author_handle}}",
        "Published: {{published}}",
        "Tags: {{tags}}",
        "",
        "## Post",
        "",
        "{{text}}",
      ]);
    case "linkedin":
      return buildTemplate([
        "# LinkedIn post",
        "",
        "Source: {{url}}",
        "Author: {{author_name}} {{author_handle}}",
        "Published: {{published}}",
        "Tags: {{tags}}",
        "",
        "## Post",
        "",
        "{{text}}",
      ]);
    case "linkedinProfile":
      return buildTemplate([
        "# {{author_name}}",
        "",
        "Source: {{url}}",
        "Handle: {{author_handle}}",
        "Tags: {{tags}}",
        "",
        "## Description",
        "",
        "{{description}}",
      ]);
    case "reddit":
      return buildTemplate([
        "# {{title}}",
        "",
        "Source: {{url}}",
        "Subreddit: {{subreddit_name}}",
        "Author: {{author_name}} {{author_handle}}",
        "Score: {{score}}",
        "Published: {{published}}",
        "Tags: {{tags}}",
        "",
        "## Post",
        "",
        "{{text}}",
      ]);
    case "annotation":
      return buildTemplate([
        "# {{target_entity.title}}",
        "",
        "Source: {{target_entity.url}}",
        "Tags: {{tags}}",
        "",
        "## Annotation",
        "",
        "{{text}}",
      ]);
    case "image":
      return buildTemplate([
        "# {{source_title}}",
        "",
        "Source: {{source_url}}",
        "Image: {{original_url}}",
        "MIME type: {{mime_type}}",
        "Tags: {{tags}}",
        "",
        "## Description",
        "",
        "{{description}}",
      ]);
    case "transcribedMedia":
      return buildTemplate([
        "# {{title}}",
        "",
        "Source: {{url}}",
        "Tags: {{tags}}",
        "",
        "## Summary",
        "",
        "{{summary}}",
        "",
        "## Description",
        "",
        "{{description}}",
      ]);
    case "chatThread":
      return buildTemplate([
        "# {{title}}",
        "",
        "Model: {{model_name}}",
        "Tags: {{tags}}",
        "",
        "## Summary",
        "",
        "{{summary}}",
      ]);
    case "twitterProfile":
      return buildTemplate([
        "# {{author_name}}",
        "",
        "Handle: {{author_handle}}",
        "Tags: {{tags}}",
        "",
        "## Description",
        "",
        "{{description}}",
        "",
        "## Links",
        "",
        "{{bio_links}}",
      ]);
    case "subreddit":
      return buildTemplate([
        "# {{title}}",
        "",
        "Display name: {{display_name}}",
        "Tags: {{tags}}",
        "",
        "## Description",
        "",
        "{{description}}",
      ]);
    case "youtubeChannel":
      return buildTemplate([
        "# {{title}}",
        "",
        "Handle: {{channel_handle}}",
        "Tags: {{tags}}",
        "",
        "## Description",
        "",
        "{{description}}",
      ]);
    case "book":
      return buildTemplate([
        "# {{title}}",
        "",
        "Subtitle: {{subtitle}}",
        "Authors: {{authors}}",
        "Publisher: {{publisher}}",
        "Published: {{published}}",
        "Pages: {{page_count}}",
        "Language: {{language}}",
        "Categories: {{categories}}",
        "Tags: {{tags}}",
        "",
        "## Description",
        "",
        "{{description}}",
      ]);
    case "audiobook":
      return buildTemplate([
        "# {{title}}",
        "",
        "Subtitle: {{subtitle}}",
        "Authors: {{authors}}",
        "Narrators: {{narrators}}",
        "Publisher: {{publisher}}",
        "Published: {{published}}",
        "Language: {{language}}",
        "Categories: {{categories}}",
        "Tags: {{tags}}",
        "",
        "## Description",
        "",
        "{{description}}",
      ]);
    default:
      return buildFallbackContentFirstDefaultTemplate(contentType);
  }
}

function buildFallbackContentFirstDefaultTemplate(
  contentType: ObsidianImportContentType,
): string {
  const titlePlaceholder = getPreferredTitlePlaceholder(contentType);
  return buildTemplate([
    `# {{${titlePlaceholder}}}`,
    "",
    "Source: {{url}}",
    "Tags: {{tags}}",
    "",
    "## Summary",
    "",
    "{{summary}}",
    "",
    "## Content",
    "",
    "{{text}}",
    "",
    "{{description}}",
  ]);
}

function buildLegacyDefaultTemplate(
  contentType: ObsidianImportContentType,
): string {
  const placeholders = getLegacyDefaultTemplatePlaceholders(contentType);
  const titlePlaceholder = getPreferredTitlePlaceholder(contentType);
  const placeholderLines = placeholders
    .map((placeholder) => `- ${placeholder.label}: {{${placeholder.path}}}`)
    .join("\n");

  return [
    "---",
    'memex_id: "{{id}}"',
    'memex_content_id: "{{content_id}}"',
    'memex_library_id: "{{library_id}}"',
    'memex_type: "{{type}}"',
    'memex_external_id: "{{external_id}}"',
    'memex_updated_at: "{{updated_at}}"',
    "---",
    "",
    "<!-- memex-content-id: {{content_id}} -->",
    "",
    `# {{${titlePlaceholder}}}`,
    "",
    "Source: {{url}}",
    "",
    "## Summary",
    "",
    "{{summary}}",
    "",
    "## Content",
    "",
    "{{text}}",
    "",
    "## Metadata",
    "",
    placeholderLines,
    "",
  ].join("\n");
}

function getLegacyDefaultTemplatePlaceholders(
  contentType: ObsidianImportContentType,
): TemplatePlaceholderDefinition[] {
  if (
    contentType === "substack" ||
    contentType === "youtubeShorts" ||
    contentType === "linkedinProfile"
  ) {
    return [];
  }

  const definition =
    OBSIDIAN_IMPORT_CONTENT_TYPE_DEFINITION_BY_TYPE.get(contentType);

  return (definition?.placeholders ?? []).filter(
    (placeholder) =>
      placeholder.path !== "published" &&
      placeholder.path !== "tags" &&
      placeholder.path !== "transcript",
  );
}

function buildTemplate(lines: string[]): string {
  return [...lines, ""].join("\n");
}

export function getPreferredTitlePlaceholder(
  contentType: ObsidianImportContentType,
): string {
  switch (contentType) {
    case "twitter":
    case "facebook":
    case "linkedin":
    case "reddit":
    case "annotation":
      return "text";
    case "image":
    case "tiktok":
      return "description";
    case "twitterProfile":
      return "author_name";
    default:
      return "title";
  }
}
