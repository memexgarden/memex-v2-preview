import type { AirtableServiceInterface, AirtableUser } from '../types'

export class AirtableService implements AirtableServiceInterface {
    constructor(
        private config: {
            apiKey: string
            baseId: string
            tableId: string
            isEmulator: boolean
        },
    ) {}

    async createOrUpdateUser(user: AirtableUser): Promise<void> {
        const { apiKey, baseId, tableId } = this.config

        if (!apiKey || !baseId || !tableId) {
            throw new Error('Airtable configuration missing')
        }

        const baseUrl = `https://api.airtable.com/v0/${baseId}/${tableId}`
        const headers = {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
        }

        const fields = {
            Email: user.email,
            Name: user.name ?? undefined,
            Type: user.type,
            'memex-user-id': user.memexUserId,
        }

        const handleError = async (
            response: Response,
            context: string,
        ): Promise<void> => {
            if (this.config.isEmulator) {
                return
            }
            const error = await response.text()
            throw new Error(
                `Airtable ${context} error: ${response.status} ${error}`,
            )
        }

        // We search for existing records first because Airtable's native upsert (performUpsert)
        // fails with a 422 error if multiple records match the merge fields (Email in our case).
        const searchUrl = `${baseUrl}?filterByFormula={Email}='${user.email.replace(
            /'/g,
            "''",
        )}'`
        const searchResponse = await fetch(searchUrl, { headers })

        if (!searchResponse.ok) {
            return handleError(searchResponse, 'search')
        }

        const { records } = (await searchResponse.json()) as {
            records: Array<{ id: string }>
        }

        if (records.length > 0) {
            // Update the first record found. If there are duplicates, we only update one to avoid the 422 error.
            const recordId = records[0].id
            const updateResponse = await fetch(`${baseUrl}/${recordId}`, {
                method: 'PATCH',
                headers,
                body: JSON.stringify({ fields }),
            })

            if (!updateResponse.ok) {
                return handleError(updateResponse, 'update')
            }
        } else {
            // Create a new record if none found
            const createResponse = await fetch(baseUrl, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    records: [{ fields }],
                }),
            })

            if (!createResponse.ok) {
                return handleError(createResponse, 'create')
            }
        }
    }
}
