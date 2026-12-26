import { useRef, useState, type PointerEvent } from 'react'

export type SignatureMethod = 'type' | 'draw' | 'upload'
export type SignatureImage = { method: 'draw' | 'upload'; png: string }
type Props = { name: string; onName: (name:string)=>void; image: SignatureImage | null;
    onImage: (image:SignatureImage|null)=>void; method: SignatureMethod; onMethod: (method:SignatureMethod)=>void; field: string; label: string }

export function RegistrationSignature({name,onName,image,onImage,method,onMethod,field,label}:Props) {
    const [error,setError]=useState('')
    const canvas=useRef<HTMLCanvasElement>(null)
    const active=useRef<number|null>(null)
    const moved=useRef(false)
    const pending=useRef(0)

    function select(next:typeof method) {
        pending.current++
        onMethod(next)
        setError('')
        onImage(null)
    }

    function coordinates(event:PointerEvent<HTMLCanvasElement>) {
        const rect=event.currentTarget.getBoundingClientRect()
        return [(event.clientX-rect.left)*event.currentTarget.width/rect.width,
            (event.clientY-rect.top)*event.currentTarget.height/rect.height] as const
    }

    function start(event:PointerEvent<HTMLCanvasElement>) {
        if (active.current!==null || event.button!==0) return
        const ctx=event.currentTarget.getContext('2d')
        if (!ctx) return
        active.current=event.pointerId
        event.currentTarget.setPointerCapture(event.pointerId)
        ctx.beginPath()
        ctx.moveTo(...coordinates(event))
        ctx.lineWidth=3
        ctx.lineCap='round'
        ctx.lineJoin='round'
        ctx.strokeStyle='#17251a'
        moved.current=false
    }

    function move(event:PointerEvent<HTMLCanvasElement>) {
        if (active.current!==event.pointerId) return
        const ctx=event.currentTarget.getContext('2d')
        if (!ctx) return
        ctx.lineTo(...coordinates(event))
        ctx.stroke()
        moved.current=true
    }

    function stop(event:PointerEvent<HTMLCanvasElement>) {
        if (active.current!==event.pointerId) return
        active.current=null
        if (moved.current) onImage({method:'draw',png:event.currentTarget.toDataURL('image/png').split(',')[1]})
    }

    async function upload(file:File|undefined) {
        if (!file) return
        const pick=++pending.current
        setError('')
        onImage(null)
        try {
            if (file.size>1024*1024 || !['image/png','image/jpeg'].includes(file.type)) throw new Error('Choose a PNG or JPEG image up to 1 MB.')
            const header=new Uint8Array(await file.slice(0,8).arrayBuffer())
            if (file.type==='image/png' ? header.join(',')!=='137,80,78,71,13,10,26,10' :
                header[0]!==255 || header[1]!==216 || header[2]!==255) throw new Error('The file content does not match the image format.')
            const bitmap=await createImageBitmap(file)
            try {
                if (!bitmap.width || !bitmap.height || bitmap.width*bitmap.height>8_000_000) throw new Error('Choose a smaller signature image.')
                const output=document.createElement('canvas')
                const scale=Math.min(1,600/bitmap.width,240/bitmap.height)
                output.width=Math.max(1,Math.round(bitmap.width*scale))
                output.height=Math.max(1,Math.round(bitmap.height*scale))
                output.getContext('2d')?.drawImage(bitmap,0,0,output.width,output.height)
                const png=output.toDataURL('image/png').split(',')[1]
                if (!png || png.length>350_000) throw new Error('Choose a simple, smaller signature image.')
                if (pending.current===pick) onImage({method:'upload',png})
            } finally { bitmap.close() }
        } catch (failure) {
            if (pending.current===pick) setError(failure instanceof Error ? failure.message : 'Could not read the image.')
        }
    }

    return <section className="space-y-3" aria-label="Electronic signing method">
        <div className="flex flex-wrap gap-2">
            {(['draw','type','upload'] as const).map(value=><button key={value} type="button" className="rounded-xl border border-current/25 px-3 py-2"
                aria-pressed={method===value} onClick={()=>select(value)}>{value==='draw'?'Draw':value==='type'?'Type':'Upload'}</button>)}
        </div>
        <label className="block">{label}<input className={field} required maxLength={160} value={name} onChange={event=>onName(event.target.value)} /></label>
        {method==='draw' && <div className="space-y-2">
            <canvas ref={canvas} aria-label="Draw your signature using touch or a mouse. Use Type for the keyboard alternative."
                role="img" width={600} height={200} className="block w-full touch-none rounded-xl bg-white"
                onPointerDown={start} onPointerMove={move} onPointerUp={stop} onPointerCancel={stop}/>
            <button type="button" className="rounded-lg border border-current/25 px-3 py-2" onClick={()=>{
                canvas.current?.getContext('2d')?.clearRect(0,0,600,200)
                onImage(null)
            }}>Clear signature</button>
            {!image && <p className="text-sm">Draw your signature, or choose Type to sign with your name only.</p>}
        </div>}
        {method==='upload' && <label className="block">Signature image (PNG or JPEG)
            <input className={field} type="file" accept="image/png,image/jpeg" onChange={event=>void upload(event.target.files?.[0])} />
        </label>}
        {image && <img className="max-h-28 max-w-full rounded-lg bg-white" src={'data:image/png;base64,'+image.png} alt="Signature preview" />}
        {error && <p role="alert">{error}</p>}
    </section>
}
