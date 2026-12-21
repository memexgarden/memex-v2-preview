import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import {
    type ConnectorListener,
    registerConnectorClient,
    serviceRows,
    signIn,
    startConnectorListener,
    test,
} from '../../fixtures.ts'
import { ConnectorConsentPageObject } from '../../page-objects/connector-consent-page-object.ts'
import { SignInPageObject } from '../../page-objects/sign-in-page-object.ts'

const CONNECTOR_NAME = 'Claude'

interface ConsentRow {
    client_id: string
    user_id: string
}

/** The one callback the connector's listener received. */
async function callback(listener: ConnectorListener): Promise<URL> {
    await expect.poll(() => listener.received.length).toBe(1)
    return listener.received[0]!
}

describe('an MCP connector asks for access', () => {
    test('approving sends an authorization code back to the connector', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const listener = await startConnectorListener()
        try {
            const connector = await registerConnectorClient(
                CONNECTOR_NAME,
                listener.redirectUri,
            )
            await signIn(app, browser, account)
            const consent = new ConnectorConsentPageObject(app, screen)
            await consent.open(connector.authorizeAddress)
            await expect(consent.approveButton).toBeVisible()

            await consent.approveButton.click()

            const returned = await callback(listener)
            expect(returned.pathname).toBe('/callback')
            expect(returned.searchParams.get('state')).toBe(connector.state)
            expect(returned.searchParams.get('code')).toBeTruthy()
            expect(returned.searchParams.get('error')).toBeNull()
            await expect(
                consent.text('Connector received the callback.'),
            ).toBeVisible()
            const consents = await serviceRows<ConsentRow>(
                'mcp_oauth_consents',
                {
                    client_id: `eq.${connector.clientId}`,
                },
            )
            expect(consents.map((row) => row.user_id)).toEqual([account.id])
            const codes = await serviceRows<ConsentRow>(
                'mcp_oauth_authorization_codes',
                {
                    client_id: `eq.${connector.clientId}`,
                    select: 'client_id,user_id',
                },
            )
            expect(codes.map((row) => row.user_id)).toEqual([account.id])
        } finally {
            await listener.close()
        }
    })

    test('cancel denies the connector and stores no consent', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const listener = await startConnectorListener()
        try {
            const connector = await registerConnectorClient(
                CONNECTOR_NAME,
                listener.redirectUri,
            )
            await signIn(app, browser, account)
            const consent = new ConnectorConsentPageObject(app, screen)
            await consent.open(connector.authorizeAddress)
            await expect(consent.approveButton).toBeVisible()

            await consent.cancelButton.click()

            const returned = await callback(listener)
            expect(returned.searchParams.get('error')).toBe('access_denied')
            expect(returned.searchParams.get('state')).toBe(connector.state)
            expect(returned.searchParams.get('code')).toBeNull()
            expect(
                await serviceRows('mcp_oauth_consents', {
                    client_id: `eq.${connector.clientId}`,
                }),
            ).toEqual([])
            expect(
                await serviceRows('mcp_oauth_authorization_codes', {
                    client_id: `eq.${connector.clientId}`,
                    select: 'client_id',
                }),
            ).toEqual([])
        } finally {
            await listener.close()
        }
    })

    test('a signed-out person signs in first, then approves', async ({
        app,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const listener = await startConnectorListener()
        try {
            const connector = await registerConnectorClient(
                CONNECTOR_NAME,
                listener.redirectUri,
            )
            const consent = new ConnectorConsentPageObject(app, screen)
            const signInPage = new SignInPageObject(app, screen)
            await consent.open(connector.authorizeAddress)
            await signInPage.openEmailLogIn()

            await signInPage.signIn(account)

            await expect(consent.approveButton).toBeVisible()
            await consent.approveButton.click()
            const returned = await callback(listener)
            expect(returned.searchParams.get('code')).toBeTruthy()
            const consents = await serviceRows<ConsentRow>(
                'mcp_oauth_consents',
                {
                    client_id: `eq.${connector.clientId}`,
                },
            )
            expect(consents.map((row) => row.user_id)).toEqual([account.id])
        } finally {
            await listener.close()
        }
    })

    test('an unknown connector is refused', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        const listener = await startConnectorListener()
        try {
            const connector = await registerConnectorClient(
                CONNECTOR_NAME,
                listener.redirectUri,
            )
            await signIn(app, browser, account)
            const consent = new ConnectorConsentPageObject(app, screen)

            // A client id nobody registered.
            await consent.open(
                connector.authorizeAddress.replace(
                    connector.clientId,
                    'memex_unregistered',
                ),
            )

            await expect(consent.text('Unknown connector client')).toBeVisible()
            await expect(consent.approveButton).toBeHidden()
            expect(listener.received).toEqual([])
        } finally {
            await listener.close()
        }
    })
})
