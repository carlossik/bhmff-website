import { useEffect, useId, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type Settings = {
    scheme: string | null
    enabled: boolean
    schemes: { code: string; label: string; sport: string }[]
    teams: { id: string; name: string; enabled: boolean | null }[]
}

export function ExternalIdentifierSettings({ organisationId, field, action }: {
    organisationId: string; field: string; action: string
}) {
    const teamFieldId = useId()
    const [settings, setSettings] = useState<Settings | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [saved, setSaved] = useState(false)
    useEffect(() => {
        let current = true
        void supabase.rpc('player_identifier_settings', { p_org: organisationId }).then(({ data, error: failure }) => {
            if (!current) return
            if (failure) setError('External identifier settings are unavailable.')
            else if (data) setSettings({ ...data, scheme: data.scheme ?? data.schemes[0]?.code ?? null })
        })
        return () => { current = false }
    }, [organisationId])
    if (!settings) return error ? <p role="alert">{error}</p> : null
    const compatible = settings.schemes.some(scheme => scheme.code === settings.scheme)
    return <form className="mt-4 space-y-3 rounded-xl border border-current/20 p-4" onSubmit={async event => {
        event.preventDefault()
        if (!compatible || busy) return
        setBusy(true)
        setError('')
        setSaved(false)
        try {
            const { error: failure } = await supabase.rpc('set_player_identifier_settings', {
                p_org: organisationId, p_scheme: settings.scheme, p_enabled: settings.enabled,
                p_overrides: settings.teams.filter(team => team.enabled !== null)
                    .map(({ id, enabled }) => ({ id, enabled })),
            })
            if (failure) setError(failure.message)
            else setSaved(true)
        } catch {
            setError('External identifier settings could not be saved. Try again.')
        } finally {
            setBusy(false)
        }
    }}>
        <h3 className="font-semibold">External player identifiers</h3>
        <p className="text-sm">Identifiers are optional. Enable a scheme only for teams that use the relevant governing body.</p>
        {!settings.schemes.length ? <p>No scheme is available for this club’s configured sport.</p> : <>
            <fieldset disabled={busy} className="space-y-3">
                <label className="block">Governing body scheme
                    <select className={field} value={settings.scheme ?? ''} onChange={event => {
                        setSaved(false)
                        setSettings({ ...settings, scheme: event.target.value })
                    }}>
                        <option value="" disabled>Select a scheme</option>
                        {settings.schemes.map(scheme => <option key={scheme.code} value={scheme.code}>{scheme.label} ({scheme.sport})</option>)}
                    </select>
                </label>
                <label className="flex gap-2"><input type="checkbox" checked={settings.enabled} onChange={event => {
                    setSaved(false)
                    setSettings({ ...settings, enabled: event.target.checked })
                }} /> Enable for teams by default</label>
                <fieldset className="grid gap-3 sm:grid-cols-2">
                    <legend className="mb-2 font-medium">Team overrides</legend>
                    {settings.teams.map(team => <div key={team.id}>
                        <label className="block" htmlFor={teamFieldId + team.id}>{team.name}</label>
                        <select id={teamFieldId + team.id} className={field} value={team.enabled === null ? 'inherit' : team.enabled ? 'on' : 'off'}
                            onChange={event => {
                                const mode = event.target.value
                                setSaved(false)
                                setSettings({ ...settings, teams: settings.teams.map(row => row.id === team.id
                                    ? { ...row, enabled: mode === 'inherit' ? null : mode === 'on' } : row) })
                            }}>
                            <option value="inherit">Inherit club default</option>
                            <option value="on">Enabled for this team</option>
                            <option value="off">Disabled for this team</option>
                        </select>
                    </div>)}
                </fieldset>
                <button className={action} disabled={!compatible}>Save identifier settings</button>
            </fieldset>
            {saved && <p role="status">Identifier settings saved.</p>}
        </>}
        {error && <p role="alert">{error}</p>}
    </form>
}
