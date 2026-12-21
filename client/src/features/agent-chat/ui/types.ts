export type ReferencedContentForLLM = Array<{
    refId: number | string
    content: ReferencedContentElements
}>

export type ReferencedHtmlElement = {
    refId: number | string
    type:
        | 'paragraph'
        | 'header1'
        | 'header2'
        | 'header3'
        | 'header4'
        | 'header5'
        | 'header6'
        | 'list'
        | 'blockquote'
        | 'code'
    text: string
}

export type ReferencedContentElements =
    | {
          type: 'page'
          pageTitle: string
          elements: ReferencedHtmlElement[]
      }
    | {
          type: 'tweet'
          tweetText: string
          author_name: string
          imageAnalysis: { [imageUrl: string]: { description: string } }
      }
    | {
          type: 'youtube-full-video' | 'youtube-highlight'
          videoTitle: string
          segments: Array<{
              refId: number | string
              text: string
              speakerName?: string
          }>
      }
    | { type: 'image'; image: string }
    | { type: 'text-selector'; highlightText: string }
    | { type: 'reddit'; redditText: string; author_name: string }
    | { type: 'linkedin'; linkedInText: string }
    | {
          type: 'ai-chat-message'
          threadTitle: string
          messageNumber: number
          content: string
      }
    | {
          type: 'annotation'
          // allow nested annotation trees (an annotation can reference any element or list of elements)
          text: string
      }
