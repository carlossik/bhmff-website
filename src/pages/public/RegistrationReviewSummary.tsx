import type { ReactNode } from 'react'
import { Pencil } from 'lucide-react'

export function ReviewSection({ label, onEdit, children }: { label: string; onEdit: () => void; children: ReactNode }) {
    return <section className="relative rounded-xl border border-[var(--registration-pending)] bg-[var(--registration-card)] p-4">
        <details open>
            <summary className="cursor-pointer pr-16 font-semibold">{label}</summary>
            <div className="mt-3 border-t border-[var(--registration-pending)] pt-3">{children}</div>
        </details>
        <button type="button" className="review-edit absolute right-4 top-3 inline-flex min-h-9 items-center gap-1 rounded-lg px-2"
            onClick={onEdit} aria-label={'Edit ' + label}><Pencil size={15} aria-hidden="true" /> Edit</button>
    </section>
}

export function ReviewFields({ rows }: { rows: readonly (readonly [string, string | undefined | null])[] }) {
    return <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
        {rows.map(([label, value]) => <div className="min-w-0" key={label}>
            <dt className="text-sm text-[var(--registration-progress-muted)]">{label}</dt>
            <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{value?.trim() || 'Not provided'}</dd>
        </div>)}
    </dl>
}
