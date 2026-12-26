import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { ConfirmDialog } from '../../common/ConfirmDialog'

type Folder = 'active' | 'archive' | 'trash' | 'removed'
type Action = 'archive' | 'trash' | 'restore' | 'empty_trash'
const folderChanged = 'thq-club-mailbox-folders-changed'

export function useMailboxFolders(org: string | null, channel: 'email' | 'whatsapp', itemKeys: string[]) {
    const key = JSON.stringify(itemKeys)
    const [snapshot, setSnapshot] = useState<{scope: string; folders: Record<string, Folder>}>()
    const [revision, setRevision] = useState(0)
    const [busy, setBusy] = useState(false)
    const [status, setStatus] = useState('')
    const scope = org + ':' + channel + ':' + key
    useEffect(() => {
        const refresh = (event: Event) => {
            if ((event as CustomEvent<string>).detail === org + ':' + channel) setRevision(value=>value+1)
        }
        window.addEventListener(folderChanged, refresh)
        return () => window.removeEventListener(folderChanged, refresh)
    }, [org,channel])
    useEffect(() => {
        if (!org) return
        let current = true
        void supabase.rpc('list_club_mailbox_folders', {p_org:org,p_channel:channel,p_items:JSON.parse(key)})
            .then(({data,error}) => {
                if (!current) return
                if (error) { setStatus('Mailbox folders could not be loaded.'); return }
                setSnapshot({scope,folders:Object.fromEntries((data ?? []).map((row:{item_key:string;folder:Folder}) => [row.item_key,row.folder]))})
            }, () => { if (current) setStatus('Mailbox folders could not be loaded.') })
        return () => { current = false }
    }, [org,channel,key,scope,revision])
    async function move(action: Action, items: string[], confirmed = false) {
        if (!org || busy) return false
        setBusy(true)
        setStatus('')
        try {
            const {data,error} = await supabase.rpc('change_club_mailbox_folder', {
                p_org:org,p_channel:channel,p_items:items,p_action:action,p_confirmed:confirmed,
            })
            if (error) throw error
            const next: Record<Action,Folder> = {archive:'archive',trash:'trash',restore:'active',empty_trash:'removed'}
            setSnapshot(previous => {
                if (previous?.scope !== scope) return previous
                const folders = {...previous.folders}
                if (action==='empty_trash') {
                    for (const id of Object.keys(folders)) if (folders[id]==='trash') folders[id]='removed'
                } else {
                    for (const id of items) folders[id]=next[action]
                }
                return {scope,folders}
            })
            window.dispatchEvent(new CustomEvent(folderChanged,{detail:org+':'+channel}))
            setStatus(data === 1 ? 'One message updated.' : `${data ?? 0} messages updated.`)
            return true
        } catch {
            setStatus('Mailbox update failed. Refresh the folder and try again.')
            return false
        } finally {setBusy(false)}
    }
    return { ready:snapshot?.scope===scope, folders:snapshot?.scope===scope ? snapshot.folders : {}, busy,status,move }
}

export function MailboxActions({folder,items,busy,move,allowEmptyTrash=false}:{
    folder:Folder;items:string[];busy:boolean;move:(action:Action,items:string[],confirmed?:boolean)=>Promise<boolean>;
    allowEmptyTrash?:boolean
}) {
    const [confirm,setConfirm]=useState(false)
    const button='rounded-xl border border-white/20 px-3 py-2 text-sm font-semibold text-[var(--thq-admin-accent)] disabled:opacity-50'
    return <div className="flex flex-wrap items-center gap-2" aria-label="Message actions">
        {folder==='active' && <button type="button" className={button} disabled={busy || !items.length}
            onClick={()=>void move('archive',items)}>Archive</button>}
        {folder!=='trash' && <button type="button" className={button} disabled={busy || !items.length}
            onClick={()=>void move('trash',items)}>Delete</button>}
        {folder!=='active' && <button type="button" className={button} disabled={busy || !items.length}
            onClick={()=>void move('restore',items)}>Restore</button>}
        {folder==='trash' && allowEmptyTrash && <button type="button" className={button} disabled={busy}
            onClick={()=>setConfirm(true)}>Empty Trash</button>}
        {confirm && <ConfirmDialog title="Empty this mailbox’s Trash?"
            message="This permanently removes items from the mailbox view. Delivery and audit records are retained. Delivered messages remain with recipients."
            confirmText="Empty Trash" onCancel={()=>setConfirm(false)}
            onConfirm={()=>{setConfirm(false);void move('empty_trash',[],true)}} />}
    </div>
}
