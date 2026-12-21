const bundle = {
    id: 'ai-chat-auto-search-steve-jobs',
    embeddings: [],
    deterministicEmbeddingInputs: [],
    queryRewrites: [],
    rerank: {
        originalQuery: 'steve jobs interview style',
        rankedMatchOrder: ['Steve Jobs’s Best Interviews'],
    },
    threadTitles: [
        {
            promptPrefix: "give me a summary of steve jobs' interview style",
            output: 'Steve Jobs Interview Style',
        },
    ],
    assistant: {
        baseResponse:
            'Steve Jobs used a direct, narrative-driven interview style focused on product vision and sharp message control.',
        iranKeywords: ['Steve Jobs', 'interviews', 'Kara Swisher'],
        biotechKeywords: [],
    },
}

export default bundle
