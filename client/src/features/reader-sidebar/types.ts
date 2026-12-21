export type ReaderSidebarContent =
    | {
          type: 'youtube-transcript'
          videoId: string
          sourceUrl?: string
          title?: string
      }
    | {
          type: 'twitter-video-transcript'
          sourceUrl: string
          title?: string
      }
    | {
          type: 'social-video-transcript'
          sourceUrl: string
          title?: string
      }
    | {
          type: 'text'
          title?: string
          sourceUrl?: string
          text: string
      }
