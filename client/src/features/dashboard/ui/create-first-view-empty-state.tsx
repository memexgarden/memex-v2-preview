import {
    Empty,
    EmptyHeader,
    EmptyTitle,
    EmptyDescription,
    EmptyContent,
} from '@/features/core/ui/coss/empty'
import { Button } from '@/features/core/ui/coss/button'
import { PlusIcon } from '@/features/icons'

type CreateFirstViewEmptyStateProps = { onCreateView: () => void }
export const CreateFirstViewEmptyState = (
    props: CreateFirstViewEmptyStateProps,
) => (
    <Empty className="h-full">
        <EmptyHeader>
            <EmptyTitle>Create your first View</EmptyTitle>
            <EmptyDescription>
                Views allow you to create, share and collaborate on searchable
                filters on your library
            </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
            <Button onClick={props.onCreateView}>
                <PlusIcon />
                Create View
            </Button>
        </EmptyContent>
    </Empty>
)
