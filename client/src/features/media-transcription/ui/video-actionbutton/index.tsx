import { useLogic } from '@/features/core/logic/use-logic'
import {
    VideoTranscriptionLogic,
    type VideoTranscriptionLogicDependencies,
} from './logic'

/**
 * Mounts the top-right Memex button on social post videos. The button opens
 * the shared `VideoActionMenu`, so this renders nothing itself.
 */
export const VideoTranscription = (
    props: VideoTranscriptionLogicDependencies,
) => {
    useLogic({
        LogicClass: VideoTranscriptionLogic,
        deps: {
            events: props.events,
            services: props.services,
            bgModules: props.bgModules,
            globalLogic: props.globalLogic,
        },
    })
    return null
}
