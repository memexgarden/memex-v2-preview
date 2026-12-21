import { ReferencedContentForLLM, ReferencedHtmlElement } from '../ui/types'

/**
 * Converts reference data to YAML format optimized for LLM processing.
 *
 * This function formats different types of references (page, tweet, youtube-full-video,
 * youtube-highlight, text-selector, annotation) into YAML. For an image,
 * the formatter serializes the full content object.
 *
 * Each reference element has a unique ID that can be referenced by the LLM. For certain
 * content types (page paragraphs and video segments), sub-elements also
 * have their own refIds to allow fine-grained referencing.
 *
 * @param referencesDataForLLMmessage - Array of reference objects with refId and content
 * @param indentLevel - Number of indentation levels to add to the output
 * @returns Array of YAML strings, one per reference, for use in separate messages
 *
 * @example
 * // Example output for 'page' type:
 * // - type: page
 * //   title: "Introduction to Machine Learning"
 * //   elements:
 * //     - {{ref-10}}
 * //       header1: "Introduction to Machine Learning"
 * //     - {{ref-11}}
 * //       paragraph: "Machine learning is a subset of artificial intelligence..."
 * //     - {{ref-12}}
 * //       paragraph: "It enables computers to learn from data without being explicitly programmed..."
 * //
 * // Note: Only the elements have refIds ({{ref-10}}, {{ref-11}}, {{ref-12}}) so the LLM
 * // can reference specific elements from the page content. The page itself is not citable.
 * // The key name matches the content type (header1, paragraph, header2, list, etc.).
 *
 * @example
 * // Example output for 'tweet' type:
 * // - {{ref-2}}
 * //   type: tweet
 * //   author: "John Doe"
 * //   content: "Just learned about neural networks! Amazing technology..."
 *
 * @example
 * // Example output for 'youtube-full-video' or 'youtube-highlight' type:
 * // - {{ref-3}}
 * //   type: youtube-highlight
 * //   title: "Python Tutorial - Part 1"
 * //   segments:
 * //     - {{ref-12}}
 * //       text: "Welcome to this Python tutorial..."
 * //     - {{ref-13}}
 * //       text: "Let's start by understanding variables..."
 * //
 * // Note: Each segment has its own refId ({{ref-12}}, {{ref-13}}) so the LLM
 * // can reference specific segments from the video transcript. The startTime
 * // is resolved externally when rendering the reference.
 *
 * @example
 * // Example output for 'text-selector' type:
 * // - {{ref-4}}
 * //   content: "Neural networks are computational models inspired by..."
 *
 * @example
 * // Example output for 'image' type:
 * // - {{ref-5}}
 * //   type: image
 * //   content: {"type":"image","image":"https://example.com/image.png"}
 *
 * @example
 * // Example output for 'annotation' type:
 * // - {{ref-6}}
 * //   type: annotation
 * //   comment: "This section explains the fundamental concepts"
 */
export function convertReferencesToYAML(
    referencesDataForLLMmessage: ReferencedContentForLLM,
    indentLevel: number = 0,
): string[] {
    const indent = '  '.repeat(indentLevel)
    const promptRefToken = (refId: number | string) => `{{ref-${refId}}}`

    return referencesDataForLLMmessage.map((ref) => {
        const content = ref.content
        let entry: string

        switch (content.type) {
            case 'page': {
                entry = `${indent}- type: ${content.type}\n`
                entry += `${indent}  title: ${JSON.stringify(content.pageTitle)}\n`
                entry += `${indent}  elements:\n`
                entry += content.elements
                    .map(
                        (element: ReferencedHtmlElement) =>
                            `${indent}    - ${promptRefToken(element.refId)}\n${indent}      ${element.type}: ${JSON.stringify(
                                element.text,
                            )}`,
                    )
                    .join('\n')
                break
            }

            case 'tweet': {
                entry = `${indent}- ${promptRefToken(ref.refId)}\n${indent}  type: ${content.type}\n`
                entry += `${indent}  author: ${JSON.stringify(content.author_name)}\n`
                entry += `${indent}  content: ${JSON.stringify(content.tweetText)}\n`
                entry += `${indent}  Attached Descriptions (reference as valid images):\n`
                entry += Object.entries(content.imageAnalysis)
                    .map(
                        ([_, analysis], i) =>
                            `${indent}    - image ${i}: ${JSON.stringify(analysis.description)}`,
                    )
                    .join('\n')
                break
            }

            case 'youtube-full-video':
            case 'youtube-highlight': {
                entry = `${indent}- ${promptRefToken(ref.refId)}\n${indent}  type: ${content.type}\n`
                entry += `${indent}  title: ${JSON.stringify(content.videoTitle)}\n`
                entry += `${indent}  segments:\n`
                entry += content.segments
                    .map((segment) =>
                        [
                            `${indent}    - ${promptRefToken(segment.refId)}`,
                            ...(segment.speakerName
                                ? [
                                      `${indent}      speaker: ${JSON.stringify(
                                          segment.speakerName,
                                      )}`,
                                  ]
                                : []),
                            `${indent}      text: ${JSON.stringify(
                                segment.text,
                            )}`,
                        ].join('\n'),
                    )
                    .join('\n')
                break
            }

            case 'text-selector': {
                entry = `${indent}- ${promptRefToken(ref.refId)}\n`
                entry += `${indent}  content: ${JSON.stringify(content.highlightText)}`
                break
            }

            case 'annotation': {
                entry = `${indent}- ${promptRefToken(ref.refId)}\n${indent}  type: ${content.type}\n`
                entry += `${indent}  comment: ${JSON.stringify(content.text)}`
                break
            }

            case 'ai-chat-message': {
                entry = `${indent}- ${promptRefToken(ref.refId)}\n${indent}  type: ${content.type}\n`
                entry += `${indent}  title: ${JSON.stringify(content.threadTitle)}\n`
                entry += `${indent}  messageNumber: ${content.messageNumber}\n`
                entry += `${indent}  content: ${JSON.stringify(content.content)}`
                break
            }

            default: {
                entry = `${indent}- ${promptRefToken(ref.refId)}\n${indent}  type: ${content.type}\n`
                entry += `${indent}  content: ${JSON.stringify(content)}`
            }
        }

        return entry
    })
}
