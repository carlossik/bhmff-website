import { useEffect, useRef, useState } from 'react'
import { Camera, FileUp, Plus } from 'lucide-react'
import { supportedReceipt } from '../../../../supabase/functions/_shared/financeReceipt'

const formats = 'image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf'
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/20 px-3 py-2 font-bold text-lime-200 hover:bg-white/10 focus-visible:ring-2'

export function ReceiptActions({open,inline=false}:{inline?:boolean;open:(file:File|null)=>void}) {
    const upload = useRef<HTMLInputElement>(null)
    const camera = useRef<HTMLDialogElement>(null)
    const video = useRef<HTMLVideoElement>(null)
    const stream = useRef<MediaStream|null>(null)
    const session = useRef(0)
    const [ready,setReady]=useState(false)
    const [hint,setHint]=useState('')
    const available=typeof navigator.mediaDevices?.getUserMedia==='function'
    function stop(){
        session.current++
        stream.current?.getTracks().forEach(track=>track.stop())
        stream.current=null
        if(video.current)video.current.srcObject=null
    }
    useEffect(()=>()=>stop(),[])
    function close(message:string){
        stop()
        camera.current?.close()
        setReady(false)
        setHint(message)
    }
    const fallback='Camera unavailable. Use Upload receipt instead.'
    const cancel=()=>close('Photo cancelled. You can use Upload receipt instead.')
    async function start(){
        const request=++session.current
        camera.current?.showModal()
        try{
            const media=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false})
            if(request!==session.current||!video.current){media.getTracks().forEach(t=>t.stop());return}
            stream.current=media
            media.getVideoTracks()[0].onended=()=>{if(request===session.current)close(fallback)}
            video.current.srcObject=media
            await video.current.play()
            if(request===session.current)setReady(true)
        }catch{if(request===session.current)close(fallback)}
    }
    function take(){
        const source=video.current
        if(!source?.videoWidth)return close(fallback)
        const request=session.current
        const canvas=document.createElement('canvas')
        canvas.width=source.videoWidth
        canvas.height=source.videoHeight
        const ctx=canvas.getContext('2d')
        if(!ctx)return close(fallback)
        ctx.drawImage(source,0,0)
        canvas.toBlob(blob=>{
            if(request!==session.current)return
            if(!blob)return close(fallback)
            close('')
            open(new File([blob],'receipt.jpg',{type:'image/jpeg'}))
        },'image/jpeg',0.9)
    }
    return <div className="my-4 space-y-2 text-sm">
        <div className={inline?"flex flex-wrap justify-center gap-2":"grid gap-2 sm:grid-cols-3"}>
            <button type="button" className={button} onClick={()=>upload.current?.click()}><FileUp size={18}/>Upload receipt</button>
            {available&&<button type="button" className={button} onClick={start}><Camera size={18}/>Take receipt photo</button>}
            {!inline&&<button type="button" className="flex min-h-11 items-center justify-center rounded-xl bg-[#d6fa69] font-bold text-[#08140d]" onClick={()=>open(null)}><Plus size={18}/>Log expense</button>}
        </div>
        <input hidden ref={upload} aria-label={inline?"Attach file":"Upload receipt file"} type="file" accept={formats}
            onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)open(file)}}/>
        <dialog ref={camera} aria-label="Receipt camera" onCancel={e=>{e.preventDefault();cancel()}}
            className="m-auto w-11/12 max-w-lg space-y-3 rounded-2xl bg-[#08140d] p-4 text-white backdrop:bg-black/80">
            <video muted playsInline ref={video} className="max-h-[60vh] w-full"/>
            <div className="flex flex-wrap justify-between gap-2">
                <button type="button" className={button} onClick={cancel}>Cancel</button>
                <button type="button" className={button+' disabled:opacity-50'} disabled={!ready} onClick={take}>Capture photo</button>
            </div>
        </dialog>
        <p className="text-slate-300">{available?'Take a photo on a supported camera, or upload':'Camera unavailable. Upload'} an image or PDF (up to 10 MB). Enter expense details manually.</p>
        {hint&&<p role="status">{hint}</p>}
    </div>
}

export function ReceiptPreview({file,change,discardLabel='Remove receipt'}:{discardLabel?:string;file:File|null;change:(file:File|null)=>void}) {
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
        <div className="rounded-xl border border-dashed border-lime-200/60 p-3 text-center" onDragOver={event=>event.preventDefault()} onDrop={event=>{
            event.preventDefault()
            const next=event.dataTransfer.files[0]
            if(next)change(next)
        }}>
            <strong>{file?'Choose another receipt':'Add a receipt'}</strong>
            <p>Drop an image or PDF here (up to 10 MB)</p>
            <ReceiptActions inline open={change}/>
        </div>
        {file && <>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="break-all">{file.name}</span>
                <button className={button} type="button" onClick={()=>change(null)}>{discardLabel}</button>
            </div>
            {preview?.file!==file ? <p role="status">Checking file…</p> : !preview.url ?
                <p role="alert">Choose a valid JPEG, PNG, WebP, HEIC or PDF up to 10 MB.</p> :
                file.type==='application/pdf' ? <a className={button} href={preview.url} target="_blank" rel="noopener noreferrer">Preview PDF</a> :
                <img className="max-h-52 rounded-xl" src={preview.url} alt="Selected receipt preview"/>}
        </>}
    </div>
}
