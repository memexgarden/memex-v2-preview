import type { FeatureStep } from './content'

export const FEATURE_STEP_COPY: Record<
    FeatureStep,
    {
        title: string
        subtitle: string
    }
> = {
    Save: {
        title: "Saved with one click.\nWe'll take it from there.",
        subtitle:
            'Transcribed. Indexed. Searchable by you and your agents when it matters most.',
    },
    Annotate: {
        title: 'Add your thoughts\nto everything. Everywhere.',
        subtitle:
            "Highlight and note down your insights when they're fresh right from the tab. No context switches. Across desktop and mobile.",
    },
    Summarize: {
        title: 'Save hours every day',
        subtitle:
            'Summarize and ask questions with\nsentence/image/timestamped references',
    },
    Search: {
        title: 'Answers built on\nyour curations',
        subtitle:
            'Search with vague memories or ask questions\nacross everything you saved.',
    },
    Share: {
        title: 'Let others explore and build on your research',
        subtitle:
            'Share chats and folders others can search and ask questions about',
    },
    Integrate: {
        title: 'Create, Write & Automate\nbacked by your taste.',
        subtitle: 'Connect any AI agent to search, save and cite your research',
    },
    AutoTag: {
        title: 'Custom Auto Tagging',
        subtitle:
            'Describe what you want and Memex sorts matches automatically',
    },
}
export const FEATURE_STEP_LABELS: Record<FeatureStep, string> = {
    Save: 'Save',
    Annotate: 'Annotate',
    Summarize: 'Summarize',
    Search: 'Ask',
    Share: 'Share',
    Integrate: 'Integrate',
    AutoTag: 'Auto-Tag',
}
