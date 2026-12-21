import { describe } from '@e2e-dev/web'
import { expect } from 'e2e'
import { signIn, test } from '../../fixtures.ts'
import { AddContentPageObject } from '../../page-objects/add-content-page-object.ts'
import { AutoTaggingPageObject } from '../../page-objects/auto-tagging-page-object.ts'
import { PhoneDashboardPageObject } from '../../page-objects/phone-dashboard-page-object.ts'

describe('the auto-tagging rules on a phone', () => {
    test('the Queue and New icons open the queue and the rule designer', async ({
        app,
        browser,
        screen,
        accounts,
    }) => {
        const account = await accounts.create()
        await signIn(app, browser, account)
        const dashboard = new PhoneDashboardPageObject(app, browser, screen)
        const addContent = new AddContentPageObject(app, screen)
        const autoTagging = new AutoTaggingPageObject(screen)
        await dashboard.goto()
        await addContent.openAutoTagging()
        await expect(autoTagging.addRulePhoneHeading).toBeVisible()
        await autoTagging.backToRulesButton.click()
        await expect(autoTagging.rulesListHeading).toBeVisible()

        await autoTagging.queueButton.click()
        await expect(autoTagging.queueDialog).toBeVisible()
        await autoTagging.closeQueueButton.click()
        await expect(autoTagging.rulesListHeading).toBeVisible()
        await expect(autoTagging.queueDialog).toBeHidden()

        await autoTagging.newRuleButton.click()
        await expect(autoTagging.addRulePhoneHeading).toBeVisible()
        await expect(autoTagging.saveButton).toBeVisible()
    })
})
