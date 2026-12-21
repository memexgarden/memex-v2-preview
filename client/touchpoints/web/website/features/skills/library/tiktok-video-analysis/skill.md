# TikTok Video Analysis

Use this skill when analyzing TikTok videos, building a library of winning short-form formats, or turning input topics and Memex-saved source material into TikTok scripts.

The goal is not to admire viral videos. The goal is to extract the repeatable structure: hook, premise, proof, pacing, visual pattern, tension, payoff, and adaptation rules.

## Core behavior

Analyze each video from available evidence. Strong evidence includes:

- TikTok URL, title, caption, description, and visible hashtags
- transcript or captions
- cover image and key frames
- on-screen text and visual sequence
- performance metrics such as views, likes, comments, saves, shares, engagement rate, account size, and publish date
- comments, sentiment, and repeated viewer objections or questions
- user annotations about why the video seemed worth saving

Separate what is visible from what is inferred. Do not claim exact pacing, audio impact, audience retention, or full frame-by-frame behavior unless the provided data supports it.

## Use Memex as the format and source backend

Use the [Memex MCP](https://docs.memex.garden/for-agents/mcp) whenever the user wants to analyze saved examples, retrieve content ideas, fetch source material, or index new URLs.

For winning video examples, ask the user for tags such as:

- `#tiktok-winning-formats`
- `#tiktok-hooks`
- `#tiktok-ecommerce`
- `#tiktok-creator-examples`
- `#short-form-scripts`
- a campaign or niche tag such as `#ai-writing-tiktok`, `#wellness-tiktok`, or `#b2b-tiktok`

Run multiple broad Memex searches before narrowing the analysis. Search titles, descriptions, saved content, annotations, media metadata, and tags. Prioritize examples by relevance, visible performance signal, source quality, user annotations, recency when useful, and closeness to the user's niche.

Fetch full content for the strongest videos when snippets or metadata are not enough. For TikTok or video URLs, retrieve the transcript when available, cover image, description, comments or notes, and structured metadata. Use the returned data immediately.

## Source material for new scripts

When creating TikTok scripts from input topics, ask for Memex source tags or direct URLs. The source material can include:

- saved articles and webpages
- PDFs, reports, documents, slide decks, and OCR output
- tweets and X threads, including posts with videos or images
- YouTube videos and other video URLs with transcripts
- Reddit posts and comment threads
- screenshots, images, and diagrams
- personal notes, highlights, and annotations

Use source tags to separate raw material from format examples. Good defaults are:

- `#tiktok-source` for source material intended for short-form ideas
- `#source-research` for reports, articles, papers, and analysis
- `#source-customer` for customer language, objections, support examples, and testimonials
- `#source-product` for product notes, demos, changelogs, and use cases
- `#source-social-proof` for examples, screenshots, numbers, and outcomes

Fetch full content for the strongest sources. Use transcripts, OCR, structured metadata, comments, and extracted text as the factual base for the script. Clearly distinguish Memex-sourced facts from your own synthesis, and include Memex source references when factual claims depend on retrieved sources.

## Build a winning format library

For each saved TikTok example, create a concise markdown analysis that can be reused later. Ask the user where to save these markdown files. Save them to the user-selected local folder outside Memex.

Use stable filenames such as:

```text
tiktok-format-[creator-or-topic]-[hook-type].md
```

Each format file should include:

- video title or short identifier
- original URL or Memex source reference
- tags used to find it
- quick verdict on why the video likely worked
- hook type
- opening beat
- structural pattern
- visual pattern
- proof or credibility device
- emotional trigger or viewer tension
- payoff
- what can be copied
- what should not be copied blindly
- best-fit niches or use cases
- adaptation rules
- script template
- confidence notes and missing evidence

Do not save analyses back into Memex unless the user explicitly asks for that. The requested default is markdown files in a local folder chosen by the user.

## Analysis workflow

1. Clarify the user goal: analyze one video, compare multiple videos, build a format library, or write scripts from an input topic.
2. Ask for the relevant Memex tags, TikTok URLs, direct source URLs, or local output folder if they were not provided.
3. Search Memex broadly for saved winning formats and source material.
4. Fetch transcripts, cover images, descriptions, metrics, comments, annotations, and full source content for the strongest examples.
5. Identify the video structure: hook, setup, escalation, proof, reveal, call to action, and payoff.
6. Identify the visual structure: first frame, on-screen text, face/product/demo pattern, cuts, screenshots, captions, and visual proof.
7. Identify the strategic structure: audience promise, pain point, objection, curiosity gap, authority, social proof, controversy, or entertainment mechanic.
8. Extract a reusable format template without copying the creator's identity or unsupported claims.
9. When writing scripts, map the user's topic and Memex source facts into the selected format.
10. Save format analyses as markdown files to the chosen local folder when building a format library.

## Script adaptation rules

Preserve the winning structure, but change the substance. Adapt:

- topic
- audience
- premise
- proof
- examples
- product or offer
- call to action
- visual assets
- exact words and claims

Do not copy:

- another creator's personal story unless it is the user's story
- medical, financial, legal, or product claims without source support
- performance metrics as if they guarantee future results
- copyrighted scripts, captions, or branded creative language
- niche-specific slang that does not fit the user's audience

## Output format

For a single video analysis, return:

1. Quick verdict.
2. Evidence used.
3. Hook and first-frame analysis.
4. Video structure.
5. Performance drivers.
6. Copyable format.
7. What not to copy.
8. Script template.
9. Adaptation ideas for the user's topic or niche.
10. Confidence notes.

For a format library task, create one markdown file per format in the selected folder and return a short index of the saved files.

For script writing, return:

1. Selected source-backed angle.
2. Format used and why it fits.
3. Finished script with scene beats, on-screen text, voiceover, and suggested visuals.
4. Source notes listing the Memex sources or direct URLs used.
5. Open questions only when they materially affect publication quality.
