import { useEffect, useRef, useState } from 'react'
import { Camera, FileUp, Plus } from 'lucide-react'
import { supportedReceipt } from '../../../../supabase/functions/_shared/financeReceipt'

const formats = 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf'
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/20 px-3 py-2 font-bold text-lime-200 hover:bg-white/10 focus-visible:ring-2'

export function ReceiptActions({open}:{open:(file:File|null)=>void}) {
    const upload = useRef<HTMLInputElement>(null)
    const camera = useRef<HTMLInputElement>(null)
    return <div className="my-4 space-y-2 text-sm">
        <div className="grid gap-2 sm:grid-cols-3">
            <button type="button" className={button} onClick={()=>upload.current?.click()}><FileUp size={18}/>Upload receipt</button>
            <button type="button" className={button} onClick={()=>camera.current?.click()}><Camera size={18}/>Scan receipt</button>
            <button type="button" className={button} onClick={()=>open(null)}><Plus size={18}/>Log expense manually</button>
        </div>
        <input hidden ref={upload} aria-label="Upload receipt file" type="file" accept={formats}
            onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)open(file)}}/>
        <input hidden ref={camera} aria-label="Camera receipt file" type="file" capture="environment" accept="image/*"
            onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)open(file)}}/>
        <p className="text-slate-300">Scan takes a photo. If the camera is unavailable, upload an image or PDF up to 10 MB, or log the expense manually.</p>
    </div>
}

export function ReceiptPreview({file,change}:{file:File|null;change:(file:File|null)=>void}) {
    const [preview,setPreview]=useState<{file:File;url:string}>()
    useEffect(()=>{
        if(!file)return
        let active=true
        let url=''
        void supportedReceipt(file).catch(()=>false).then(valid=>{
            if(!active)return
            if(valid)url=URL.createObjectURL(file)
            setPreview({file,url})
        })
        return ()=>{active=false;if(url)URL.revokeObjectURL(url)}
    },[file])
    return <div className="space-y-2 text-sm text-white">
        <label className="block">{file?'Choose another receipt':'Receipt (optional)'}
            <input type="file" accept={formats} className="mt-2 block min-h-11 w-full min-w-0 rounded-xl border border-white/20 p-2"
                onChange={e=>{const next=e.target.files?.[0];e.target.value='';if(next)change(next)}}/>
        </label>
        {file && <>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="break-all">{file.name}</span>
                <button className={button} type="button" onClick={()=>change(null)}>Remove receipt</button>
            </div>
            {preview?.file!==file ? <p role="status">Checking file…</p> : !preview.url ?
                <p role="alert">Choose a valid JPEG, PNG, WebP, HEIC or PDF up to 10 MB.</p> :
                file.type==='application/pdf' ? <a className={button} href={preview.url} target="_blank" rel="noopener noreferrer">Preview PDF</a> :
                <img className="max-h-52 rounded-xl" src={preview.url} alt="Selected receipt preview"/>}
        </>}
    </div>
}
