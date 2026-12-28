import {useEffect,useRef,useState} from 'react'
import {TriangleAlert,X} from 'lucide-react'
import {clubFinanceService} from '../../../services/clubFinanceService'
import type {ClubFinanceExpense} from '../../../types/clubFinanceTypes'
import {ReceiptPreview} from './ReceiptTools'
import {supportedReceipt} from '../../../../supabase/functions/_shared/financeReceipt'

type Props={
    org:string
    row:ClubFinanceExpense
    amount:string
    replace:boolean
    close:()=>void
    saved:()=>void
}
export function ReceiptCorrection({org,row,amount,replace,close,saved}:Props){
    const modal=useRef<HTMLDialogElement>(null)
    const cancel=useRef<HTMLButtonElement>(null)
    const [file,setFile]=useState<File|null>(null)
    const [valid,setValid]=useState(false)
    const [busy,setBusy]=useState(false)
    const [error,setError]=useState('')
    const working=useRef(false)
    useEffect(()=>{
        const dialog=modal.current!
        dialog.showModal()
        cancel.current?.focus()
        return ()=>dialog.close()
    },[])
    useEffect(()=>{
        let current=true
        if(file)void supportedReceipt(file).catch(()=>false).then(ok=>{if(current)setValid(ok)})
        return ()=>{current=false}
    },[file])
    async function confirm(){
        if(working.current||!row.receiptPath||(replace&&(!file||!valid)))return
        working.current=true
        setBusy(true)
        setError('')
        try{
            const path=replace&&file?await clubFinanceService.uploadExpenseReceipt(org,file):null
            if(replace&&!path)throw Error()
            await clubFinanceService.correctExpenseReceipt(org,row.id,row.receiptPath,path)
            saved()
        }catch{
            setError('Could not confirm the change. Refresh expenses and check the current receipt before retrying.')
            working.current=false
            setBusy(false)
        }
    }
    const verb=replace?'Replace':'Remove'
    return <dialog ref={modal} aria-labelledby="correction-title" aria-describedby="correction-info"
        onCancel={event=>{event.preventDefault();if(!working.current)close()}}
        className="m-auto max-h-[90dvh] w-11/12 max-w-xl overflow-y-auto rounded-2xl border border-white/20 bg-[#0b1810] p-5 text-sm text-white backdrop:bg-black/75">
        <fieldset className="min-w-0 space-y-4" disabled={busy}>
            <div className="flex items-center justify-between gap-2">
                <h3 id="correction-title" className="flex items-center gap-2 text-xl font-bold"><TriangleAlert className="text-orange-300"/>{verb} receipt?</h3>
                <button type="button" aria-label="Close correction" className="p-2" onClick={close}><X/></button>
            </div>
            <div className="flex justify-between gap-3 rounded-xl bg-black/30 p-3 font-bold">
                <span className="min-w-0 break-words">{row.description}</span><span>{amount}</span>
            </div>
            <p id="correction-info">{replace?
                'Choose and preview the correct receipt. The existing receipt stays attached until the replacement succeeds. The expense and its amount will remain unchanged.':
                'Are you sure you want to remove the receipt from this expense? The expense and its amount will remain unchanged. The expense will be marked as missing a receipt. You can attach the correct file later.'}</p>
            {replace&&<ReceiptPreview discardLabel="Discard selection" file={file} change={next=>{setValid(false);setFile(next);setError('')}}/>}
            <p className="text-slate-300">This action will be recorded in the audit history.</p>
            {error&&<p role="alert" className="text-red-200">{error}</p>}
            <div className="flex flex-wrap justify-end gap-3">
                <button type="button" ref={cancel} className="rounded-xl bg-white/10 px-4 py-3 font-bold focus-visible:ring-2" onClick={close}>Cancel</button>
                <button type="button" disabled={replace&&!valid} onClick={confirm}
                    className={'rounded-xl px-4 py-3 font-bold disabled:opacity-50 '+(replace?'bg-[#d6fa69] text-black':'bg-red-700 text-white')}>
                    {busy?'Saving…':verb+' receipt'}
                </button>
            </div>
        </fieldset>
    </dialog>
}
