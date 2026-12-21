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
export const TermsPage: FC = () => {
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
                title={'Terms of Service | Memex'}
                description={'The rules and conditions for using Memex.'}
                canonicalUrl={getWebsiteUrl('/terms')}
                ogImage={SHARED_OG_IMAGE_URLS.content}
                structuredData={createBreadcrumbSchema([
                    { name: 'Home', path: '/' },
                    { name: 'Terms of Service', path: '/terms' },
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
                    Terms of Service
                </h1>
                <p className={'mt-3.5 mb-10 text-muted-foreground text-sm'}>
                    Last Updated: December 31, 2025
                </p>

                <section className={'mb-8 leading-relaxed'}>
                    <p className={'my-4'}>
                        By using the Memex website and services, you are
                        agreeing to be bound by the following terms and
                        conditions.
                    </p>
                </section>

                <section className={'mb-8 leading-relaxed'}>
                    <h2 className={'mt-5 mb-4 font-bold text-2xl'}>
                        1. Account Terms
                    </h2>
                    <ul className={'my-4 ms-9 list-disc ps-6'}>
                        <li className={'mb-2'}>
                            You must be 13 years or older to use this Service.
                        </li>
                        <li className={'mb-2'}>
                            You must provide a valid email address and any other
                            information requested in order to complete the
                            signup process.
                        </li>
                        <li className={'mb-2'}>
                            You are responsible for maintaining the security of
                            your account and password.
                        </li>
                    </ul>
                </section>

                <section className={'mb-8 leading-relaxed'}>
                    <h2 className={'mt-5 mb-4 font-bold text-2xl'}>
                        2. Use of Service
                    </h2>
                    <p className={'my-4'}>
                        Your use of the Service is at your sole risk. The
                        service is provided on an "as is" and "as available"
                        basis.
                    </p>
                </section>

                <section className={'mb-8 leading-relaxed'}>
                    <h2 className={'mt-5 mb-4 font-bold text-2xl'}>
                        3. Modifications to the Service and Prices
                    </h2>
                    <p className={'my-4'}>
                        Memex reserves the right at any time to modify or
                        discontinue the Service (or any part thereof) with or
                        without notice.
                    </p>
                </section>

                <section className={'mb-8 leading-relaxed'}>
                    <h2 className={'mt-5 mb-4 font-bold text-2xl'}>
                        4. Copyright and Content Ownership
                    </h2>
                    <p className={'my-4'}>
                        We claim no intellectual property rights over the
                        material you provide to the Service. Your profile and
                        materials uploaded remain yours.
                    </p>
                </section>

                <section className={'mb-8 leading-relaxed'}>
                    <h2 className={'mt-5 mb-4 font-bold text-2xl'}>
                        5. General Conditions
                    </h2>
                    <p className={'my-4'}>
                        You must not modify, adapt or hack the Service or modify
                        another website so as to falsely imply that it is
                        associated with the Service or Memex.
                    </p>
                </section>
            </div>
        </div>
    )
}
