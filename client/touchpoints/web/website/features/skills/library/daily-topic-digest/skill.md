# Daily Topic Digest

Use this skill when creating a daily digest from topics the user has saved in Memex over the past week, plus material explicitly tagged `#digest`.

The goal is a concise update brief that starts from the user's own saved interests, maps topic frequency, finds fresh web updates for the highest-signal topics, and explains why those updates matter.

## Core behavior

Build the digest in two distinct phases:

1. Use Memex to understand the user's saved topic base.
2. Use the agent's native web search tool to find current news or updates for those topics.

Do not use Memex as the web news search backend. Memex is the source of the user's saved interests, tags, annotations, and summaries. Native web search is the source of fresh external updates.

## Use Memex for saved-topic discovery

Use the [Memex MCP](https://docs.memex.garden/for-agents/mcp) to retrieve source context from the user's library.

Retrieve:

- everything saved in the last seven days
- everything tagged `#digest`, even when it was saved earlier

For the initial collection pass, request summaries, titles, descriptions, tags, annotations, saved dates, URLs, and available metadata. Do not fetch full content unless a summary is missing, too vague to classify, or needed to resolve an important ambiguity.

Run multiple broad Memex searches before narrowing the topic map. Search titles, descriptions, saved content summaries, annotations, tags, transcripts, OCR text, and media metadata when available. Prioritize retrieved results by recency, user annotations, source quality, and explicit `#digest` tagging.

Clearly distinguish Memex-sourced context from the agent's own synthesis, and include Memex source references when claims depend on saved items.

## Topic mapping

Extract topics from the retrieved summaries and metadata.

A topic can be:

- a company, product, person, project, protocol, model, or tool
- a market, industry, policy area, research area, or technology category
- a recurring question, problem, trend, tactic, or user-defined theme
- a tag cluster from Memex when tags are more reliable than titles

Normalize aliases before counting. For example, treat closely related labels such as `OpenAI`, `ChatGPT`, and a specific OpenAI model as one topic only when the saved items are about the same underlying theme. Keep them separate when the distinction changes the news search.

Create a frequency map with:

- topic name
- count of matching Memex items
- strongest supporting Memex tags or annotations
- representative saved sources
- recency signal from the saved items
- why the topic appears important for this digest

Use frequency as the starting point, not the only ranking signal. Promote a lower-frequency topic when it is tagged `#digest`, has strong user annotations, is very recent, or appears strategically important. Deprioritize noisy topics that appear only because of generic words.

## Native web search

Search the web for each selected topic using the agent's native web search tool, not Memex.

For each topic, search for current:

- news
- product updates
- launches
- research papers and reports
- changelogs
- funding, acquisition, partnership, or hiring signals
- regulation, policy, security, or standards updates
- community discussion when it adds useful context

Prefer primary or high-quality sources: official blogs, documentation, changelogs, filings, research papers, reputable news outlets, company announcements, standards bodies, and authoritative project repositories.

Compare publish dates and event dates. Prioritize recent updates, but include older updates when they are newly relevant to the user's saved-topic pattern. Do not present stale material as new.

If the web search returns weak or unrelated results for a topic, say that clearly and either skip the topic or include a short "no material update found" note.

## Digest synthesis

Connect web updates back to the Memex topic map. The digest should answer:

- What topics appeared most often in the user's recent saves or `#digest` items?
- What changed on the open web since those topics became visible in Memex?
- Which updates are worth attention today?
- What should the user read, watch, decide, or track next?

Avoid generic news roundups. Every included update should have a clear relationship to the user's Memex saves, tags, annotations, or topic frequency.

Do not invent facts, quotes, metrics, dates, product details, or source relationships. Attribute external updates to web sources and saved-interest signals to Memex sources.

## Output format

Return:

1. Executive summary: 3-5 bullets on the most important updates.
2. Topic frequency map: a compact table with topic, Memex count, signal, and reason for inclusion.
3. Updates by topic: for each selected topic, list the freshest relevant updates, why they matter, and source links.
4. Recommended actions: what to read, monitor, tag, or follow up on next.
5. Source notes: separate Memex source references from web search sources.

Keep the digest concise by default. Use a longer format only when the user asks for a comprehensive brief.

## Common traps

- Fetching full Memex content for every item instead of using summaries first.
- Treating `#digest` as the only source scope and ignoring the last seven days of saves.
- Counting raw keywords as topics without merging aliases or removing generic terms.
- Searching current news through Memex instead of the agent's native web search.
- Including web updates that are not connected to the user's saved topics.
- Hiding uncertainty when a topic has weak Memex support or weak web update support.
