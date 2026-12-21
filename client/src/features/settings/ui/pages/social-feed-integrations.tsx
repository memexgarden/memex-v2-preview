import { Fragment } from 'react'
import { Separator } from '@/features/core/ui/coss/separator'
import {
    Card,
    CardFrame,
    CardFrameDescription,
    CardFrameHeader,
    CardFrameTitle,
} from '@/features/core/ui/coss/card'
import {
    FACEBOOK_REEL_SAVE_TYPES,
    INSTAGRAM_SAVE_TYPES,
    SPECIAL_TAG_TYPE_TO_NAME,
    TIKTOK_SAVE_TYPES,
    YOUTUBE_SHORTS_SAVE_TYPES,
} from '@app/common/features/page-interactions/constants'
import {
    FACEBOOK_REELS_INTEGRATION_DESCRIPTIONS,
    INSTAGRAM_INTEGRATION_DESCRIPTIONS,
    INSTAGRAM_INTEGRATION_LABELS,
    TIKTOK_INTEGRATION_DESCRIPTIONS,
    YOUTUBE_SHORTS_INTEGRATION_DESCRIPTIONS,
} from '../constants'
import { SaveTypeRow } from './save-type-row'
import type { SettingsPageProps } from './types'

export function SocialFeedIntegrations({
    logic,
    settings,
}: Pick<SettingsPageProps, 'logic' | 'settings'>) {
    return (
        <>
            <CardFrame
                render={<section />}
                id="settings-instagram"
                tabIndex={-1}
                aria-label={settings.instagramIntegration.label}
            >
                <CardFrameHeader>
                    <CardFrameTitle render={<h2 />}>
                        {settings.instagramIntegration.label}
                    </CardFrameTitle>
                    <CardFrameDescription>
                        {settings.instagramIntegration.description}
                    </CardFrameDescription>
                </CardFrameHeader>
                <Card>
                    <div className="flex flex-col">
                        {INSTAGRAM_SAVE_TYPES.map((saveType, index) => (
                            <Fragment key={saveType}>
                                {index > 0 && <Separator />}
                                <SaveTypeRow
                                    title={
                                        INSTAGRAM_INTEGRATION_LABELS[saveType]
                                    }
                                    description={
                                        INSTAGRAM_INTEGRATION_DESCRIPTIONS[
                                            saveType
                                        ]
                                    }
                                    ariaLabel={`Toggle ${INSTAGRAM_INTEGRATION_LABELS[saveType]}`}
                                    enabled={settings.instagramIntegration.config.enabledSaveTypes.includes(
                                        saveType,
                                    )}
                                    onChange={(checked) => {
                                        void logic.setInstagramIntegrationSaveTypeEnabled(
                                            saveType,
                                            checked,
                                        )
                                    }}
                                />
                            </Fragment>
                        ))}
                    </div>
                </Card>
            </CardFrame>

            <CardFrame
                render={<section />}
                id="settings-tiktok"
                tabIndex={-1}
                aria-label={settings.tiktokIntegration.label}
            >
                <CardFrameHeader>
                    <CardFrameTitle render={<h2 />}>
                        {settings.tiktokIntegration.label}
                    </CardFrameTitle>
                    <CardFrameDescription>
                        {settings.tiktokIntegration.description}
                    </CardFrameDescription>
                </CardFrameHeader>
                <Card>
                    <div className="flex flex-col">
                        {TIKTOK_SAVE_TYPES.map((saveType, index) => (
                            <Fragment key={saveType}>
                                {index > 0 && <Separator />}
                                <SaveTypeRow
                                    title={SPECIAL_TAG_TYPE_TO_NAME[saveType]}
                                    description={
                                        TIKTOK_INTEGRATION_DESCRIPTIONS[
                                            saveType
                                        ]
                                    }
                                    ariaLabel={`Toggle TikTok ${SPECIAL_TAG_TYPE_TO_NAME[saveType]}`}
                                    enabled={settings.tiktokIntegration.config.enabledSaveTypes.includes(
                                        saveType,
                                    )}
                                    onChange={(checked) => {
                                        void logic.setTikTokIntegrationSaveTypeEnabled(
                                            saveType,
                                            checked,
                                        )
                                    }}
                                />
                            </Fragment>
                        ))}
                    </div>
                </Card>
            </CardFrame>

            <CardFrame
                render={<section />}
                id="settings-facebook-reels"
                tabIndex={-1}
                aria-label={settings.facebookReelsIntegration.label}
            >
                <CardFrameHeader>
                    <CardFrameTitle render={<h2 />}>
                        {settings.facebookReelsIntegration.label}
                    </CardFrameTitle>
                    <CardFrameDescription>
                        {settings.facebookReelsIntegration.description}
                    </CardFrameDescription>
                </CardFrameHeader>
                <Card>
                    <div className="flex flex-col">
                        {FACEBOOK_REEL_SAVE_TYPES.map((saveType, index) => (
                            <Fragment key={saveType}>
                                {index > 0 && <Separator />}
                                <SaveTypeRow
                                    title={SPECIAL_TAG_TYPE_TO_NAME[saveType]}
                                    description={
                                        FACEBOOK_REELS_INTEGRATION_DESCRIPTIONS[
                                            saveType
                                        ]
                                    }
                                    ariaLabel={`Toggle Facebook Reels ${SPECIAL_TAG_TYPE_TO_NAME[saveType]}`}
                                    enabled={settings.facebookReelsIntegration.config.enabledSaveTypes.includes(
                                        saveType,
                                    )}
                                    onChange={(checked) => {
                                        void logic.setFacebookReelsIntegrationSaveTypeEnabled(
                                            saveType,
                                            checked,
                                        )
                                    }}
                                />
                            </Fragment>
                        ))}
                    </div>
                </Card>
            </CardFrame>

            <CardFrame
                render={<section />}
                id="settings-youtube-shorts"
                tabIndex={-1}
                aria-label={settings.youtubeShortsIntegration.label}
            >
                <CardFrameHeader>
                    <CardFrameTitle render={<h2 />}>
                        {settings.youtubeShortsIntegration.label}
                    </CardFrameTitle>
                    <CardFrameDescription>
                        {settings.youtubeShortsIntegration.description}
                    </CardFrameDescription>
                </CardFrameHeader>
                <Card>
                    <div className="flex flex-col">
                        {YOUTUBE_SHORTS_SAVE_TYPES.map((saveType, index) => (
                            <Fragment key={saveType}>
                                {index > 0 && <Separator />}
                                <SaveTypeRow
                                    title={SPECIAL_TAG_TYPE_TO_NAME[saveType]}
                                    description={
                                        YOUTUBE_SHORTS_INTEGRATION_DESCRIPTIONS[
                                            saveType
                                        ]
                                    }
                                    ariaLabel={`Toggle YouTube Shorts ${SPECIAL_TAG_TYPE_TO_NAME[saveType]}`}
                                    enabled={settings.youtubeShortsIntegration.config.enabledSaveTypes.includes(
                                        saveType,
                                    )}
                                    onChange={(checked) => {
                                        void logic.setYoutubeShortsIntegrationSaveTypeEnabled(
                                            saveType,
                                            checked,
                                        )
                                    }}
                                />
                            </Fragment>
                        ))}
                    </div>
                </Card>
            </CardFrame>
        </>
    )
}
