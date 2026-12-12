import { useEffect, useState } from 'react';
import { supabase } from '../../../lib/supabaseClient';

type Props = {
    organisationId: string;
    initialTitle: string;
    onSaved: (title: string) => void;
};

export function DelegatedRoleTitleSettings({ organisationId, initialTitle, onSaved }: Props) {
    const [title, setTitle] = useState(initialTitle);
    const [savedTitle, setSavedTitle] = useState(initialTitle);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');

    useEffect(() => {
        setTitle(initialTitle);
        setSavedTitle(initialTitle);
        setMessage('');
        setError('');
    }, [initialTitle, organisationId]);

    async function saveTitle(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const nextTitle = title.trim();
        setMessage('');
        setError('');
        if (nextTitle.length < 3 || nextTitle.length > 60) {
            setError('Enter a title between 3 and 60 characters.');
            return;
        }
        setSaving(true);
        try {
            const { data, error: rpcError } = await supabase.rpc('set_delegated_admin_title', {
                p_organisation: organisationId,
                p_title: nextTitle,
            });
            if (rpcError) throw rpcError;
            const persisted = typeof data === 'string' ? data : nextTitle;
            setTitle(persisted);
            setSavedTitle(persisted);
            onSaved(persisted);
            setMessage('Display title saved for this organisation.');
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : 'Unable to save display title.');
        } finally {
            setSaving(false);
        }
    }

    return (
        <section aria-labelledby="delegated-title-heading" className="rounded-3xl border border-lime-900/50 bg-[#0b150a] p-6">
            <h3 id="delegated-title-heading" className="text-lg font-black text-white">Delegated access — display title</h3>
            <p className="mt-2 text-sm text-slate-300">
                Choose what your organisation calls its delegated administrators, such as School Coordinator,
                Team Manager or Athlete Coordinator. This changes labels only, not access permissions.
            </p>
            <form onSubmit={saveTitle} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
                <label className="flex-1 text-sm font-semibold text-slate-200">
                    Custom role title
                    <input type="text" value={title} maxLength={60} required
                        onChange={(event) => setTitle(event.target.value)}
                        className="mt-2 w-full rounded-xl border border-lime-900/70 bg-[#071006] px-4 py-3 text-white focus:border-lime-400 focus:outline-none"
                        aria-describedby="delegated-title-help" />
                </label>
                <button type="submit" disabled={saving || title.trim() === savedTitle}
                    className="rounded-xl bg-lime-400 px-5 py-3 font-bold text-black disabled:cursor-not-allowed disabled:opacity-50">
                    {saving ? 'Saving…' : 'Save title'}
                </button>
            </form>
            <p id="delegated-title-help" className="mt-2 text-xs text-slate-400">
                Technical role: delegated_admin. Only authorised organisation administrators can change this title.
            </p>
            {message && <p role="status" className="mt-2 text-sm text-lime-300">{message}</p>}
            {error && <p role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
        </section>
    );
}
