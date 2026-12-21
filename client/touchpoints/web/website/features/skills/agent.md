# Skill Library Authoring Notes

Use this guide when adding new skills to the website skill library. This file is
intended as the instruction context for agents that create Memex-owned skills
from workflow ideas, user needs, saved examples, and external skill inspiration.

When starting from an existing skill or example, use it as inspiration rather
than a template to preserve. Identify the underlying user job, remove source
tooling, source marketplace, and source-brand assumptions, then adapt the
workflow to Memex's target audience use cases and capabilities: second-brain
retrieval, source grounding, annotations, tags, saved web content, media
transcripts, and follow-up context.

## File Structure

Each skill lives in its own folder under `library/`. The folder name must match the skill `id`.

Example:

```text
library/my-new-skill/
  metadata.json
  skill.md
```

## Metadata

Put listing data in `metadata.json`. This file is loaded for overview pages and landing page previews, so keep it small.

Required fields:

```json
{
    "id": "my-new-skill",
    "title": "My New Skill",
    "description": "A concise description of what this skill helps an agent do with Memex.",
    "seoTitle": "Intent-Focused Search Title | Memex",
    "seoDescription": "A concise search-result summary of the problem this skill solves with Memex.",
    "seoKeywords": [
        "primary search intent phrase",
        "alternate agent workflow phrase",
        "specific Memex use case phrase"
    ],
    "faq": [
        {
            "question": "SEO-focused question the skill detail page should answer",
            "answer": "Concise answer grounded in what the Memex-backed skill helps the agent do."
        }
    ],
    "tags": ["research", "writing"],
    "featured": false
}
```

Rules:

- `id` must match the folder name.
- `title` and `description` appear on cards.
- `seoTitle` should target the human search intent for the skill detail page and include the Memex brand where it fits.
- `seoDescription` should explain the practical Memex-backed workflow the skill helps a user or agent perform.
- `seoKeywords` should contain 3-5 natural language search phrases. Use them to guide page copy and skill naming; do not use single-word tags here.
- `faq` should contain 2-4 SEO-focused questions and concise answers for the skill detail page. Target practical search intent around the workflow, not generic product claims.
- `tags` must use the available tag list below.
- `featured: true` only controls whether the skill can appear in landing page previews. Add the id to `FEATURED_SKILL_IDS` in `skill-ids.ts` when featuring a skill.

## Skill Markdown

Put the actual skill instructions in `skill.md`. This file is only loaded on the skill detail page.

Keep the markdown focused on agent behavior:

- what Memex content to retrieve
- how to reason over retrieved sources
- expected output format
- caveats or source-grounding rules
- how the workflow uses Memex capabilities in a way that is specific to the target audience

Every `skill.md` should include instructions for using the Memex MCP when the
agent needs Memex sources. Link to the Memex MCP docs:

- `https://docs.memex.garden/for-agents/mcp`

When a skill needs Memex sources, instruct the agent to:

- run multiple broad Memex searches before narrowing the answer
- search across titles, descriptions, saved content, annotations, and tags when relevant
- prioritize retrieved results by relevance, source quality, user annotations, and recency when useful
- fetch specific content's full content when snippets or metadata are not enough
- clearly distinguish Memex-sourced facts from the agent's own synthesis
- include Memex source references in the output whenever factual claims depend on retrieved sources

Do not duplicate metadata inside `skill.md` unless the instruction text needs it.
Do not carry over external marketplace names, source-project branding, or
references to unrelated skills unless they are explicitly part of a Memex-owned
integration.

## Available Tags

Use only these tags for `metadata.json`:

- `analysis`
- `customer-success`
- `marketing`
- `partnerships`
- `product`
- `productivity`
- `research`
- `sales`
- `social`
- `writing`
