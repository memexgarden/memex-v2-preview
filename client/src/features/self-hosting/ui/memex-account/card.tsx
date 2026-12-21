import { formatCredits } from '@app/common/features/entitlements/utils/usage-balance'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { ConfirmationDialog } from '@/features/core/ui/components/confirmation-dialog'
import { Badge } from '@/features/core/ui/coss/badge'
import { Button } from '@/features/core/ui/coss/button'
import { Form } from '@/features/core/ui/coss/form'
import { Input } from '@/features/core/ui/coss/input'
import {
    SegmentedControl,
    SegmentedControlItem,
} from '@/features/core/ui/coss/segmented-control'
import { Separator } from '@/features/core/ui/coss/separator'
import { CreditPrices } from '@/features/entitlements/ui/add-credits'
import { AdminRow, AdminSection, UnloadedRow } from '../admin-section'
import { MemexAccountConnectDialog } from './connect-dialog'
import type { MemexAccountLogic } from './logic'

/** The memex.garden account of this server, which pays for AI search credits and social content. */
export function MemexAccountCard({ logic }: { logic: MemexAccountLogic }) {
    const state = useLogicState(logic)
    const { account, savingKey, requesting, disconnecting } = state
    const connected = account !== null && account.balanceMicros !== null
    const busy = savingKey || requesting || disconnecting
    // Without the memex.garden frame an API key is the only way to connect.
    const showKeyForm = state.editingKey || !state.canSignIn

    return (
        <>
            <AdminSection
                id="settings-instance-memex-account"
                actionNames={['memex-account']}
                error={state.error}
                title="memex.garden account"
                icon="memexLogoSolid"
                description={state.prices?.estimate}
                action={
                    account &&
                    !connected &&
                    state.canSignIn && (
                        <SegmentedControl
                            role="group"
                            aria-label="How to connect"
                            size="sm"
                        >
                            <SegmentedControlItem
                                aria-pressed={!state.editingKey}
                                data-checked={state.editingKey ? undefined : ''}
                                disabled={busy}
                                onClick={() => logic.setEditingKey(false)}
                            >
                                Sign in
                            </SegmentedControlItem>
                            <SegmentedControlItem
                                aria-pressed={state.editingKey}
                                data-checked={state.editingKey ? '' : undefined}
                                disabled={busy}
                                onClick={() => logic.setEditingKey(true)}
                            >
                                Use API
                            </SegmentedControlItem>
                        </SegmentedControl>
                    )
                }
            >
                {!account && (
                    <UnloadedRow
                        title="Account"
                        error={state.loadError}
                        onRetry={() => void logic.load()}
                    />
                )}
                {account && connected && (
                    <>
                        <AdminRow
                            title="Account"
                            description={
                                account.kind === 'api-key'
                                    ? 'Connected with an API key.'
                                    : 'Signed in on memex.garden.'
                            }
                            value={
                                <>
                                    <Badge variant="success">Connected</Badge>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        disabled={busy}
                                        onClick={() => void logic.disconnect()}
                                    >
                                        Disconnect
                                    </Button>
                                </>
                            }
                        />
                        <Separator />
                        <AdminRow
                            title="Credits"
                            value={
                                <>
                                    <span className="text-sm">
                                        {formatCredits(
                                            account.balanceMicros ?? 0,
                                        )}
                                    </span>
                                    {account.kind === 'instance-token' &&
                                        state.canSignIn && (
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                loading={requesting}
                                                disabled={busy}
                                                onClick={() =>
                                                    void logic.connect()
                                                }
                                            >
                                                Add credits
                                            </Button>
                                        )}
                                </>
                            }
                        />
                    </>
                )}
                {account && !connected && !showKeyForm && (
                    <AdminRow
                        title="Account"
                        value={
                            <>
                                <Badge variant="secondary">Not connected</Badge>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    loading={requesting}
                                    disabled={busy}
                                    onClick={() => void logic.connect()}
                                >
                                    Sign in on memex.garden
                                </Button>
                            </>
                        }
                    />
                )}
                {account && !connected && showKeyForm && (
                    <Form onSubmit={logic.saveApiKey}>
                        <AdminRow
                            title="memex.garden API key"
                            description="Memex checks the key with memex.garden before it saves it."
                        >
                            <div className="flex w-full items-center gap-2">
                                <Input
                                    size="sm"
                                    type="password"
                                    required
                                    aria-label="memex.garden API key"
                                    autoComplete="off"
                                    disabled={busy}
                                    value={state.apiKey}
                                    onChange={(event) =>
                                        logic.setApiKey(
                                            event.currentTarget.value,
                                        )
                                    }
                                />
                                <Button
                                    type="submit"
                                    variant="outline"
                                    size="sm"
                                    loading={savingKey}
                                    disabled={busy || !state.apiKey.trim()}
                                >
                                    Save
                                </Button>
                            </div>
                        </AdminRow>
                    </Form>
                )}
                <Separator />
                {state.prices ? (
                    <AdminRow title="What the credits pay for, per item">
                        <CreditPrices items={state.prices.items} unfolded />
                    </AdminRow>
                ) : (
                    <UnloadedRow
                        title="What the credits pay for, per item"
                        error={state.pricesLoadError}
                        onRetry={() => void logic.loadPrices()}
                    />
                )}
            </AdminSection>
            <MemexAccountConnectDialog frame={logic.plugins.frame} />
            <ConfirmationDialog logic={logic.plugins.confirmation} />
        </>
    )
}
