import type { ReactNode, RefObject } from 'react'
import type { MemexEditorRef } from '@/features/editor/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import { ComposerActionGroup } from '@/features/core/ui/coss/composer'
import { RecordingTrigger } from './recording-trigger'
import { LazyVoiceRecordingLogic } from './lazy-voice-recording-logic'

export function AnnotationVoiceInput({
    editorRef,
    children,
}: {
    editorRef: RefObject<MemexEditorRef | null>
    children: ReactNode
}) {
    const { services, bgModules, globalLogic } = useUIContext()
    const inputs: ConstructorParameters<
        typeof LazyVoiceRecordingLogic
    >[0]['initialInputs'] = {
        voiceCaptureService: services.voiceCapture,
        mediaTranscription: bgModules.mediaTranscription,
        browserFile: services.browserFile,
        editorRef,
        modelSelection: {
            kind: 'auto',
        },
    }
    const { logic: voiceInputLogic, state: voiceInput } = useLogic({
        LogicClass: LazyVoiceRecordingLogic,
        deps: { globalReader: globalLogic.reader, bgModules },
        inputs,
    })
    return (
        <>
            <ComposerActionGroup
                className={
                    voiceInput.recording?.isExpanded ? 'flex-1' : undefined
                }
            >
                {voiceInput.startRecordingError && (
                    <span role="alert">{voiceInput.startRecordingError}</span>
                )}
                {voiceInput.recording?.isExpanded &&
                voiceInput.footer &&
                voiceInput.controller ? (
                    <voiceInput.footer
                        logic={voiceInput.recording}
                        voiceInputLogic={voiceInput.controller}
                    />
                ) : (
                    <RecordingTrigger
                        disabled={
                            voiceInput.startRecordingState === 'running' ||
                            voiceInput.recording?.isDisabled === true
                        }
                        onStart={voiceInputLogic.startRecording}
                        size="sm"
                        tooltip="Dictate annotation"
                    />
                )}
            </ComposerActionGroup>
            {!voiceInput.recording?.isExpanded && children}
        </>
    )
}
