import { Card, CardPanel, CardTitle } from '@/features/core/ui/coss/card'
import { Tile } from '@/features/core/ui/project-registry/tile/tile'
import Icon from '@/features/icons/icon'
import {
    Tabs,
    TabsList,
    TabsPanel,
    TabsTab,
} from '@/features/core/ui/coss/tabs'

import {
    ANDROID_PLAY_STORE_URL,
    CHROME_WEBSTORE_DOWNLOAD_URL,
    IOS_APP_STORE_URL,
} from '@/features/onboarding/download-target'
import { useThemeState } from '@/features/ui-theme/provider'
export { Capabilities } from './capabilities'
import { HERO_PREVIEW_SLUG } from '@/features/demo-mode/config'

function Preview() {
    const { isDark } = useThemeState()
    return (
        // oxlint-disable-next-line react/iframe-missing-sandbox -- The same-origin dashboard preview uses app scripts and storage.
        <iframe
            title="Saved items in Memex"
            src={`/dashboard?demo=${HERO_PREVIEW_SLUG}&cards=capture&uiTheme=${isDark ? 'dark' : 'light'}`}
            loading="lazy"
            height="560"
            className="block w-full"
        />
    )
}

const browsers = ['Brave', 'Edge', 'Arc', 'Opera', 'Vivaldi', 'Chromium']
const mobileApps = [
    { label: 'iOS', icon: 'apple', href: IOS_APP_STORE_URL },
    { label: 'Android', icon: 'android', href: ANDROID_PLAY_STORE_URL },
] as const

function InstallCards() {
    return (
        <div className="mx-auto mt-8 flex max-w-2xl flex-col gap-3 md:flex-row md:gap-6">
            <Card
                className="group flex-1"
                render={
                    <a
                        href={CHROME_WEBSTORE_DOWNLOAD_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Install browser extension for Chrome and other Chromium browsers"
                    />
                }
            >
                <CardPanel className="flex flex-col items-center justify-center">
                    <div className="flex h-8 items-center gap-2 sm:gap-3">
                        <Icon icon="chrome" originalImage size={24} />
                        {browsers.map((browser) => (
                            <img
                                key={browser}
                                src={`/public/files/images/browser-logos/${browser.toLowerCase()}.png`}
                                alt={browser}
                                width={24}
                                height={24}
                            />
                        ))}
                    </div>
                    <CardTitle className="mt-4">
                        <span className="group-hover:underline">
                            Install browser extension
                        </span>
                    </CardTitle>
                </CardPanel>
            </Card>
            <div className="grid grid-cols-2 gap-3 md:w-72">
                {mobileApps.map(({ label, icon, href }) => (
                    <Card
                        key={label}
                        className="group"
                        render={
                            <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Get Memex for ${label}`}
                            />
                        }
                    >
                        <CardPanel className="flex flex-col items-center justify-center">
                            <Icon icon={icon} size={32} />
                            <CardTitle className="mt-4">
                                <span className="group-hover:underline">
                                    {label}
                                </span>
                            </CardTitle>
                        </CardPanel>
                    </Card>
                ))}
            </div>
        </div>
    )
}

export function Capture() {
    return (
        <>
            <div id="feature-annotate" className="scroll-mt-20">
                <Preview />
            </div>
            <InstallCards />
        </>
    )
}

const workflows = [
    [
        'Writing',
        'Start with Decouple Media’s video on nuclear waste and the IAEA guide to small modular reactors.',
        'Outline an article about how reactor size affects waste storage. Show me which questions these two sources leave open.',
        'A first draft with sources you can check.',
    ],
    [
        'Outreach',
        'Start with the interview about how Duolingo reignited user growth.',
        'Draft a question for the growth team about which experiment they would repeat with a smaller budget.',
        'An introduction with a real reason to talk.',
    ],
    [
        'Code',
        'Start with the paper Generative Agents and its description of memory retrieval.',
        'Sketch a retrieval function that balances recency, importance and relevance. Cite the section behind each choice.',
        'A design decision grounded in prior research.',
    ],
]
export function Workflows() {
    return (
        <Tabs defaultValue="Writing" className="mx-auto max-w-3xl items-center">
            <TabsList className="mb-4" aria-label="Research workflows">
                {workflows.map(([title]) => (
                    <TabsTab key={title} value={title}>
                        {title}
                    </TabsTab>
                ))}
            </TabsList>
            {workflows.map(([title, input, prompt, outcome]) => (
                <TabsPanel key={title} value={title} className="w-full">
                    <Tile className="flex flex-col text-center">
                        <p className="text-muted-foreground">{input}</p>
                        <blockquote className="text-balance text-xl font-medium sm:text-2xl">
                            “{prompt}”
                        </blockquote>
                        <p>{outcome}</p>
                    </Tile>
                </TabsPanel>
            ))}
        </Tabs>
    )
}
