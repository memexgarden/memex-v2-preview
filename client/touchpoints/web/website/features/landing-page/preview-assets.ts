import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from '@app/common/features/demo-mode/types'
import { getMemexUserAvatarAssetPath } from '@app/common/features/users/avatar-url'

export function createPreviewAssets(
    imageUrl: (file: string) => string,
    profileId: string,
    companyId: string,
) {
    const michelle = imageUrl('hero-preview/michelle.jpg')
    const vyld = imageUrl('hero-preview/vyld.jpg')
    const vyldBanner = imageUrl('hero-preview/vyld-banner.jpg')
    const assets = new Map<string, string>([
        [
            'images/avatars/rumble-channel/triggernometry',
            imageUrl('hero-preview/trigger.jpg'),
        ],
        [
            'images/avatars/instagram/jens.heitmann',
            imageUrl('hero-preview/jens-heitmann.jpg'),
        ],
        [
            'images/avatars/reddit/whatisnuclear',
            imageUrl('hero-preview/what-is-nuclear.png'),
        ],
        ['images/favicons/arxiv_org', imageUrl('hero-preview/arxiv_org.png')],
        [
            'images/favicons/h1gallery_com',
            imageUrl('hero-preview/h1gallery_com.webp'),
        ],
        [
            'images/favicons/brief_bismarckanalysis_com',
            imageUrl('hero-preview/brief_bismarckanalysis_com.png'),
        ],
        [
            'images/favicons/lennysnewsletter_com',
            imageUrl('hero-preview/lennysnewsletter_com.png'),
        ],
        [
            'images/favicons/slatestarcodexabridged_com',
            imageUrl('hero-preview/slatestarcodexabridged_com.ico'),
        ],
        ['images/favicons/iaea_org', imageUrl('hero-preview/iaea_org.ico')],
        [`images/avatars/linkedin-profile/${profileId}`, michelle],
        ['images/avatars/linkedin/michelle-kuepper', michelle],
        ['images/avatars/linkedin/vyld', vyld],
        [`images/avatars/linkedin-company/${companyId}`, vyld],
        [`images/banners/linkedin-company/${companyId}`, vyldBanner],
        [
            'images/avatars/youtube-channel/9cf20691-14bd-5586-b669-6f75aeb3714d',
            imageUrl('hero-preview/decouple-avatar.webp'),
        ],
        [
            'images/avatars/tiktok/_bryan_johnson_',
            imageUrl('hero-preview/bryan-johnson-avatar.webp'),
        ],
        [
            'images/avatars/twitter/energybants',
            imageUrl('hero-preview/mark-nelson-avatar.webp'),
        ],
        [
            'images/banners/twitter/energybants',
            imageUrl('hero-preview/mark-nelson-banner.webp'),
        ],
        [
            'images/avatars/twitter/MartinBJensen',
            imageUrl('hero-preview/martin-avatar.webp'),
        ],
        [
            'images/avatars/twitter/martinbjensen',
            imageUrl('hero-preview/martin-avatar.webp'),
        ],
        [
            'images/banners/twitter/MartinBJensen',
            imageUrl('hero-preview/martin-banner.webp'),
        ],
        [
            'images/banners/twitter/martinbjensen',
            imageUrl('hero-preview/martin-banner.webp'),
        ],
        [
            'images/avatars/tiktok/tjrobertson52',
            imageUrl('hero-preview/tj-robertson-avatar.webp'),
        ],
        [
            'images/avatars/youtube-channel/c24a4f3f-4418-5050-9ad9-c1a35b936bcd',
            imageUrl('hero-preview/copywriting-avatar.webp'),
        ],
        [
            'images/avatars/linkedin/charlotte-sophie-schmitt',
            imageUrl('hero-preview/seo-avatar.webp'),
        ],
        [
            'images/avatars/instagram/bryanjohnson',
            imageUrl('hero-preview/bryan-avatar.webp'),
        ],
        [
            'images/avatars/twitter/pmitu',
            imageUrl('hero-preview/paul-mit-avatar.webp'),
        ],
        [
            'https://unavatar.io/twitter/pmitu',
            imageUrl('hero-preview/paul-mit-avatar.webp'),
        ],
        [
            'images/avatars/youtube-channel/UCHnyfMqiRRG1u-2MsSQLbXA',
            imageUrl('hero-preview/veritasium-avatar.webp'),
        ],
        [
            'images/avatars/youtube-channel/uchnyfmqirrg1u-2mssqlbxa',
            imageUrl('hero-preview/veritasium-avatar.webp'),
        ],
        [
            'images/banners/youtube-channel/UCHnyfMqiRRG1u-2MsSQLbXA',
            imageUrl('hero-preview/veritasium-banner.webp'),
        ],
        [
            'images/banners/youtube-channel/uchnyfmqirrg1u-2mssqlbxa',
            imageUrl('hero-preview/veritasium-banner.webp'),
        ],
        [
            'images/avatars/substack/e0b4435c-7e6f-5894-9ec3-8f29a1aa3883',
            imageUrl('hero-preview/kieran-avatar.webp'),
        ],
        [
            'images/avatars/facebook/17841411705513301',
            imageUrl('hero-preview/zita-avatar.webp'),
        ],
        [
            'images/avatars/youtube-channel/72ae3101-8f3b-5847-b7e1-4c1b8412836f',
            imageUrl('hero-preview/engineering-avatar.webp'),
        ],
        [
            'images/avatars/twitter/jefftangx',
            imageUrl('hero-preview/jeff-tang-avatar.webp'),
        ],
        [
            'https://unavatar.io/twitter/jefftangx',
            imageUrl('hero-preview/jeff-tang-avatar.webp'),
        ],
        [
            'images/avatars/reddit/t5_pkms',
            imageUrl('hero-preview/pkms-avatar.webp'),
        ],
        [
            'images/banners/reddit/t5_pkms',
            imageUrl('hero-preview/pkms-banner.webp'),
        ],
        [
            'images/avatars/youtube-channel/30336b4d-a2fd-5ff0-ae79-02208961cca2',
            imageUrl('hero-preview/aging-avatar.webp'),
        ],
        [
            'images/avatars/reddit/SureBobcat834',
            imageUrl('hero-preview/reddit-growth-avatar.webp'),
        ],
        [
            'images/avatars/twitter/christina_p',
            imageUrl('hero-preview/christina-avatar.webp'),
        ],
        [
            'images/banners/twitter/christina_p',
            imageUrl('hero-preview/christina-banner.webp'),
        ],
        [
            'images/avatars/youtube-channel/UC2D2CMWXMOVWx7giW1n3LIg',
            imageUrl('hero-preview/huberman-avatar.webp'),
        ],
        [
            'images/avatars/youtube-channel/uc2d2cmwxmovwx7giw1n3lig',
            imageUrl('hero-preview/huberman-avatar.webp'),
        ],
        [
            'images/banners/youtube-channel/UC2D2CMWXMOVWx7giW1n3LIg',
            imageUrl('hero-preview/huberman-banner.webp'),
        ],
        [
            'images/banners/youtube-channel/uc2d2cmwxmovwx7giw1n3lig',
            imageUrl('hero-preview/huberman-banner.webp'),
        ],
        [
            'images/avatars/substack/44765c84-f36b-525e-809c-1690158b0ee4',
            imageUrl('hero-preview/posthog-avatar.webp'),
        ],
        [
            'images/avatars/facebook/17841456570341668',
            imageUrl('hero-preview/ava-avatar.webp'),
        ],
        [
            'images/avatars/youtube-channel/55e2a125-fa60-5dea-8c0e-c298465e0f3c',
            imageUrl('hero-preview/mobility-avatar.webp'),
        ],
        [
            getMemexUserAvatarAssetPath(LOCAL_LANDING_DEMO_OWNER_USER_ID),
            imageUrl('logo512.webp'),
        ],
    ])
    return { assets, michelle, vyld, vyldBanner }
}
