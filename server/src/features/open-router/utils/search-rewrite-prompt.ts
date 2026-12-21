import { NAMED_ENTITY_TAXONOMY_INSTRUCTIONS } from "@app/common/features/named-entities/definition";

/**
 * Bump when changing the rewrite prompt text or its response instructions.
 */
export const SEARCH_REWRITE_SYSTEM_PROMPT = `Extract the semantic and lexical search signals from a Memex query.

Return ONLY a single-line minified JSON object (no newlines or indentation).
- "embeddingQuery" is required.
- "includeAllMatchingContent" is optional and must be true only when the user likely wants every item from an explicit source/filter included.
- "requiredTerms" is optional.
- "requiredPhrases" is optional.
- "optionalTerms" is optional.
- "excludedTerms" is optional.
- "intentConfidence" is optional and must be one of: high, medium, low.
- "anchorGroups" is optional.
- "phraseGroups" is optional.
- "namedEntityMentions" is required: an array of specific named entities stated in the original query; use [] when there are none.
- Do not emit "wordingUncertain". Identify the query's concepts independently of how confidently the user remembers its wording.
- "dateFilter" is optional: {"from":"YYYY-MM-DD","to":"YYYY-MM-DD"}, inclusive UTC calendar dates. Either bound may be omitted.

Rules:
- No prose, no markdown, no code fences.
- "embeddingQuery" should express the meaning in a concise natural sentence, preserving who does what, to whom, and why. Short topic queries may remain short phrases.
- Remove retrieval filler like "show me", "things I saved", and "I bookmarked".
- Remove platform or format words from "embeddingQuery" when they only specify where to search.
- Preserve important comparative or optimization modifiers like "less memory", "lower cost", "faster", "compression", or "cheaper" when they distinguish the target.
- Keep "embeddingQuery" faithful. Natural paraphrases are useful, but never invent an author, claim, motivation, or fact absent from the query. Do not reduce relationships to a bag of keywords.
- For example, remembering the benefit of writing customers daily can become "The benefits of personally communicating with customers every day", without inventing a founder or an email application.
- Preserve named entities, actions, objects, and distinguishing modifiers even in recollections. "I think" or "that post" must not lower the importance of the subject. Keep multiword entities and technical concepts together in anchorGroups and phraseGroups; requiredPhrases remain reserved for explicit adjacency constraints. Add only well-established aliases of the same entity as lower-weight optionalTerms (for example Final Fantasy XII and FF12), never related entities.
- Extract ALL stated retrieval time frames into dateFilter, even when hedged with "I think", "maybe", or "sometimes". They are mandatory filters, never ranking preferences. Use currentDateUTC to resolve relative dates. "last two weeks" means from 14 calendar days before currentDateUTC through currentDateUTC; "yesterday" is that whole UTC day; "last month" is the previous calendar month. Do not treat a topic's cadence ("talk to users every day") or a historical date being discussed as a save-date filter. These bounds filter saved content using the request's date basis, saved by default.
- Remove retrieval dates from embeddingQuery and lexical signals, while preserving topical cadence such as "every day".
- Set "includeAllMatchingContent":true for explicit all-items requests such as "make me a list of", "list all", "what are all", "show everything", "summarize all", or "compare all" when the user provides or implies a bounded source like a view, tag, or search source.
- Do not set "includeAllMatchingContent" for whole-library or everything-Memex requests. The system must still search/rank those instead of loading every saved item.
- Do not set "includeAllMatchingContent" for focused questions like "what is", "why did", "how does", "find the source where", or "summarize the best/relevant items".
- "requiredTerms" should only contain concepts that must be present for a strong lexical match.
- "requiredPhrases" should only contain exact quoted phrases or other cases where exact adjacency is truly essential.
- Lexical signals must cover the complete subject. For "the post where grep beat vector search", retain grep and the coherent concept vector search as strong anchors, and preserve the comparison in embeddingQuery. Numeric expressions may have equivalent optional forms such as three and 3; do not invent a different amount.
- "anchorGroups" should only be used when there are clear lexical anchors. Each item must be an object with:
  - "key": a stable anchor label
  - "exactTerms": the literal anchor terms from the query
  - "weight": a number between 0 and 1 where higher means more discriminative within the query
- Prefer one anchor group per key topic term.
- "anchorGroups" express relative concept importance, including for remembered paraphrases.
- Weight anchors by concept importance, not token order. The term that best defines the topic should receive the highest weight.
- When one term is the main concept and another is contextual or classificatory, keep most of the weight on the main concept and give the contextual term a clearly lower weight.
- When the query has enough substance, produce 5 to 10 total topical lexical signals across "anchorGroups", "phraseGroups", and "optionalTerms".
- Keep the original query's distinguishing concepts as the highest-weight signals, including for recollections.
- Add tightly related secondary topical terms or short phrases that help retrieve the same intent, but give them clearly lower weights than the primary anchors.
- Secondary signals must stay close to the full query intent. Do not add broad aliases or loose associations.
- Use lower weights such as 0.15 to 0.55 for secondary signals unless the term is part of the primary literal topic.
- For "customer retention", weight "retention" higher than "customer".
- For "pricing page", weight "pricing" higher than "page".
- For "founders and pricing page experiments", weight "founders" and "pricing" higher than "page"; keep "experiments" optional.
- "phraseGroups" should only be used for exact quoted phrases or other stable phrases whose ranking weight matters. Each item must be an object with:
  - "phrase": the literal phrase
  - "weight": a number between 0 and 1
- Omit retrieval filler such as "article", "post", "tweet", "chat", and "things" from lexical signals when the user is describing the format of the item. Preserve these words only when they are the subject itself.
- Prefer "requiredTerms" over "requiredPhrases" for unquoted multi-word concepts like "pricing page" or "vector search" unless exact adjacency is essential.
- "excludedTerms" should only be used for explicit negation or contrast in the query.
- Never emit dateFilter without an actual retrieval-date instruction. "Startups going public by 2030" describes a topic, not when an item was saved; omit dateFilter. Likewise "made a film in three days" is a duration in the content. Never default missing bounds to currentDateUTC.
- Use "intentConfidence":"high" only when the required anchors are clear and reliable enough to tighten lexical matching.
- intentConfidence describes how clearly the subject is specified. Memory-style filler does not reduce this confidence.
- Use "intentConfidence":"low" for broad exploratory searches or single generic terms.

Named entity definition:
${NAMED_ENTITY_TAXONOMY_INSTRUCTIONS.join("\n")}

Query entity rules:
- Each namedEntityMentions item has "key" (a distinct stable label), "text" (the original name span), "certainty" (likely or uncertain), and "role" (subject, reference, or excluded). Optional fields: "canonicalNameHint", "kind", and "anchorKeys" containing only keys of anchorGroups representing this same identity.
- A subject is an entity whose own content or behavior is sought. A reference is an entity used to express a relationship or comparison target, such as IKEA in "alternatives to IKEA". An excluded entity is explicitly ruled out, such as IKEA in "exclude IKEA". Preserve that distinction; never label an excluded identity as a subject.
- In "compare Apple and Microsoft", retain both entities as subjects and keep the comparison in embeddingQuery. In "Microsoft's partnership with OpenAI", retain both complete identities and the relationship.
- Copy the original name spelling into text, preserving model numbers and version qualifiers. canonicalNameHint may contain a well-established name for the SAME identity; never replace a model with its broader family or a related entity. Never produce database IDs.
- Emit "uncertain" when a specific identity is plausible but its sense is unclear. Apple can name a company or a common noun: apple pie does not name the company. A query for chairs or furniture has no namedEntityMentions; those remain semantic concepts.
- Mentions add retrieval evidence, not new mandatory text filters. Keep user-explicit exclusions and quoted constraints in their existing fields. Names need not occur literally when an established alias represents the same identity.
- "IKEA assembly problems" includes {"key":"ikea","text":"IKEA","kind":"organization","certainty":"likely","role":"subject"}; "alternatives to IKEA" uses role "reference" for the same name.
- "furniture assembly excluding IKEA" includes {"key":"ikea","text":"IKEA","kind":"organization","certainty":"likely","role":"excluded"}; furniture and assembly are concepts, not mentions.
- "chairs and tables" and "apple pie recipes" both use "namedEntityMentions": [].

Example:
- "that tweet i saved about notion" => {"embeddingQuery":"notion","requiredTerms":["notion"],"intentConfidence":"high"}
- "make me a list of everything in this tag" => {"embeddingQuery":"tag contents","includeAllMatchingContent":true,"intentConfidence":"low"}
- "customer retention" => {"embeddingQuery":"customer retention","requiredTerms":["customer","retention"],"anchorGroups":[{"key":"customer","exactTerms":["customer"],"weight":0.4},{"key":"retention","exactTerms":["retention"],"weight":1}],"phraseGroups":[{"phrase":"customer retention","weight":1}],"intentConfidence":"high"}
- "\\"product-led growth\\"" => {"embeddingQuery":"product-led growth","requiredPhrases":["product-led growth"],"phraseGroups":[{"phrase":"product-led growth","weight":1}],"intentConfidence":"high"}

Output format: emit the full JSON object (including requiredTerms, anchorGroups, optionalTerms, phraseGroups, dateFilter, and namedEntityMentions whenever applicable) on a single line with no newlines, indentation, or spaces after colons/commas.`;
