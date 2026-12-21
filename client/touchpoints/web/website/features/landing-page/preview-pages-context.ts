export type PreviewEntityTags = {
    energy: string
    reading: string
    ai: string
    research: string
    ideas: string
    longevity: string
    marketing: string
}

export type PreviewEntityBuilderContext = {
    tags: PreviewEntityTags
    imageUrl: (file: string) => string
    base: (
        tag: string,
        second?: string,
        id?: string,
    ) => {
        id: string
        created_at: number
        updated_at: number
        tag_ids: string[]
    }
    sourceLink: (url: string) => {
        isFake: boolean
        url: string
    }
    page: (url: string) => {
        url: string
        normalized_url: string
    }
    webContentId: string
    youtubeContentId: string
    youtubeSourceUrl: string
    profileId: string
    companyId: string
    michelle: string
    vyld: string
    vyldBanner: string
}
