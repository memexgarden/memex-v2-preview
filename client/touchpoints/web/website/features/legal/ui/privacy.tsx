import { Button } from '@/features/core/ui/coss/button'
import type { FC } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { SEOMeta } from '../../page-head/ui/seo'
import { createBreadcrumbSchema } from '../../../utils/seo-schemas'
import { getWebsiteUrl, SHARED_OG_IMAGE_URLS } from '../../../site-config'
import { MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM } from '@/features/auth/ui/mobile-oauth-bridge'
import { ArrowLeftIcon } from '@/features/icons'

function getDashboardBackTarget(search: string): string {
    const currentParams = new URLSearchParams(search)
    const preservedParams = new URLSearchParams()
    for (const key of [
        'mobilePreview',
        'mobilePlatform',
        MOBILE_OAUTH_CALLBACK_URL_QUERY_PARAM,
    ]) {
        const value = currentParams.get(key)
        if (value != null) {
            preservedParams.set(key, value)
        }
    }
    const queryString = preservedParams.toString()
    return queryString.length > 0 ? `/dashboard?${queryString}` : '/'
}
export const PrivacyPage: FC = () => {
    const navigate = useNavigate()
    const location = useLocation()
    const backTarget = getDashboardBackTarget(location.search)
    return (
        <div
            className={'min-h-screen bg-background px-4 text-foreground'}
            // Reviewed: RX-04
            style={{
                paddingTop: '8rem',
                paddingBottom: '5rem',
            }}
        >
            <SEOMeta
                title={'Privacy Policy | Memex'}
                description={
                    'Our commitment to your privacy and how we handle your data.'
                }
                canonicalUrl={getWebsiteUrl('/privacy')}
                ogImage={SHARED_OG_IMAGE_URLS.content}
                structuredData={createBreadcrumbSchema([
                    { name: 'Home', path: '/' },
                    { name: 'Privacy Policy', path: '/privacy' },
                ])}
            />
            <div className={'mx-auto max-w-200'}>
                <Button
                    variant={'link'}
                    onClick={() => navigate(backTarget)}
                    className={'-ms-3 -mt-1.5 mb-3'}
                >
                    <ArrowLeftIcon aria-hidden={true} />
                    Back to Home
                </Button>
                <h1 className={'mt-5 mb-2 font-extrabold text-4xl'}>
                    Privacy Policy
                </h1>
                <p className={'mt-3.5 mb-10 text-muted-foreground text-sm'}>
                    Last Updated: December 31, 2025
                </p>

                <section className={'mb-8 leading-relaxed'}>
                    <p className={'my-4'}>
                        At Memex, we take your privacy seriously. This policy
                        describes how we collect, use, and handle your
                        information when you use our website, software, and
                        services.
                    </p>
                </section>

                <section className={'mb-8 leading-relaxed'}>
                    <h2 className={'mt-5 mb-4 font-bold text-2xl'}>
                        1. Information We Collect
                    </h2>
                    <p className={'my-4'}>
                        We collect information to provide better services to all
                        our users. This includes:
                    </p>
                    <ul className={'my-4 ms-9 list-disc ps-6'}>
                        <li className={'mb-2'}>
                            <strong>Account Information:</strong> When you sign
                            up for an account, we collect your email address and
                            basic profile information.
                        </li>
                        <li className={'mb-2'}>
                            <strong>Usage Data:</strong> We collect information
                            about how you interact with our services, such as
                            features used and time spent on the platform.
                        </li>
                        <li className={'mb-2'}>
                            <strong>Content:</strong> Your saved pages, notes,
                            and highlights are stored securely in our backend
                            infrastructure.
                        </li>
                    </ul>
                </section>

                <section className={'mb-8 leading-relaxed'}>
                    <h2 className={'mt-5 mb-4 font-bold text-2xl'}>
                        2. How We Use Information
                    </h2>
                    <p className={'my-4'}>
                        We use the information we collect to provide, maintain,
                        protect, and improve our services, and to develop new
                        ones. This includes personalizing your experience and
                        providing AI-powered insights.
                    </p>
                </section>

                <section className={'mb-8 leading-relaxed'}>
                    <h2 className={'mt-5 mb-4 font-bold text-2xl'}>
                        3. AI Services and Data Processing
                    </h2>
                    <p className={'my-4'}>
                        To provide our AI-powered features, we use OpenRouter as
                        a gateway to various large language models. This allows
                        us to dynamically select and adapt to the most suitable
                        models over time to ensure the best performance and
                        quality. Currently, we primarily utilize models from
                        providers such as Google and OpenAI.
                    </p>
                    <p className={'my-4'}>
                        When you use these features, the relevant content (such
                        as your notes or page highlights) is sent to these
                        providers to generate the requested AI response. This
                        information is processed according to our privacy
                        standards and is not used by these third parties to
                        train their general models.
                    </p>
                </section>

                <section className={'mb-8 leading-relaxed'}>
                    <h2 className={'mt-5 mb-4 font-bold text-2xl'}>
                        4. Data Security
                    </h2>
                    <p className={'my-4'}>
                        We work hard to protect Memex and our users from
                        unauthorized access to or unauthorized alteration,
                        disclosure, or destruction of information we hold. We
                        utilize industry-standard encryption and security
                        practices provided by our infrastructure partners.
                    </p>
                </section>

                <section className={'mb-8 leading-relaxed'}>
                    <h2 className={'mt-5 mb-4 font-bold text-2xl'}>
                        5. Data Deletion
                    </h2>
                    <p className={'my-4'}>
                        You have full control over your data. You can delete all
                        your stored information at any time by navigating to{' '}
                        <strong>
                            Settings &gt; My Account &gt; Delete account
                        </strong>{' '}
                        within the application.
                    </p>
                    <p className={'my-4'}>
                        Once initiated, your data will be immediately removed
                        from your active account. For your protection against
                        accidental deletion, we retain a backup that is
                        recoverable for 7 days, after which the data is
                        permanently purged from our systems.
                    </p>
                </section>

                <section className={'mb-8 leading-relaxed'}>
                    <h2 className={'mt-5 mb-4 font-bold text-2xl'}>
                        6. Contact Us
                    </h2>
                    <p className={'my-4'}>
                        If you have any questions about this Privacy Policy,
                        please contact us at privacy@memex.garden.
                    </p>
                </section>
            </div>
        </div>
    )
}
