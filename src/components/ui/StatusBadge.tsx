import './statusBadge.css'

const palette = {
    blue: ['Draft', 'Scheduled', 'Invited'],
    amber: ['Pending', 'Awaiting response', 'Awaiting Meta', 'Maybe', 'Unpaid', 'Unconfirmed', 'Part paid', 'Pending approval'],
    purple: ['Submitted', 'Queued'],
    green: ['Approved', 'Delivered', 'Paid', 'Confirmed', 'Present', "I'm In", 'Completed', 'Resolved', 'Accepted', 'Cleared', 'Received'],
    red: ['Rejected', 'Failed', 'Overdue', 'Absent', "I'm Out", 'Revoked', 'Declined', 'Void'],
    lime: ['Active', 'Live'],
    cyan: ['In progress', 'Processing', 'Sent', 'Submitting'],
    orange: ['Cancelled', 'Postponed', 'Late'],
    grey: ['Archived', 'Inactive', 'Expired', 'Closed', 'Paused', 'Disabled'],
} as const

function statusKey(value: string) {
    return value.trim().toLowerCase().replace(/[’']/g, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
}

const statuses = new Map(Object.entries(palette).flatMap(([tone, labels]) =>
    labels.map(label => [statusKey(label), { label, tone }] as const),
))

type Props = {
    status?: string | null
    label?: string
    theme?: 'light' | 'dark'
    count?: number | string
}

export function StatusBadge({ status, label, theme, count }: Props) {
    const key = statusKey(status ?? '')
    const known = statuses.get(key)
    const text = label ?? known?.label ?? (key ? key.charAt(0).toUpperCase() + key.slice(1) : 'Unknown')

    return <span
        className={count === undefined
            ? 'thq-status inline-flex max-w-full items-center rounded-md px-2 py-1 text-xs font-semibold leading-snug wrap-break-word'
            : 'thq-status grid min-w-0 gap-1 rounded-xl p-3 text-xs font-semibold leading-snug wrap-break-word'}
        data-status-tone={known?.tone ?? 'grey'}
        data-status-theme={theme}
    >
        {count !== undefined && <strong className="text-lg tabular-nums">{count}</strong>}
        {text}
    </span>
}
