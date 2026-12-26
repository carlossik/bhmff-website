import { useEffect, useRef, useState } from 'react'

const imageSize = 720
const input = 'block w-full rounded-lg border border-[var(--registration-control-border,var(--profile-border,currentColor))] bg-[var(--registration-input,var(--profile-input,transparent))] px-3 py-2 text-inherit'
const action = 'rounded-lg border border-[var(--registration-pending,var(--profile-border,currentColor))] px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2'

export function RegistrationPhoto({ photo, onChange, disabled }: {
    photo: File | null; onChange: (file: File | null) => void; disabled: boolean
}) {
    const [source, setSource] = useState<HTMLImageElement | null>(null)
    const [preview, setPreview] = useState('')
    const [camera, setCamera] = useState(false)
    const [ready, setReady] = useState(false)
    const [error, setError] = useState('')
    const [zoom, setZoom] = useState(1)
    const [x, setX] = useState(50)
    const [y, setY] = useState(50)
    const video = useRef<HTMLVideoElement>(null)
    const stream = useRef<MediaStream | null>(null)
    const cameraRequest = useRef(0)
    const imageRequest = useRef(0)
    const cropSourceUrl = useRef<string | undefined>(undefined)
    const canvas = useRef<HTMLCanvasElement>(null)

    function stopCamera() {
        cameraRequest.current++
        stream.current?.getTracks().forEach(track => track.stop())
        stream.current = null
    }
    function clearCropSource() {
        if (cropSourceUrl.current) URL.revokeObjectURL(cropSourceUrl.current)
        cropSourceUrl.current = undefined
    }

    useEffect(() => () => { stopCamera(); imageRequest.current++; clearCropSource() }, [])
    useEffect(() => {
        if (!photo) { setPreview(''); return }
        const url = URL.createObjectURL(photo)
        setPreview(url)
        return () => URL.revokeObjectURL(url)
    }, [photo])
    useEffect(() => {
        if (camera && video.current) video.current.srcObject = stream.current
    }, [camera])
    useEffect(() => {
        const context = canvas.current?.getContext('2d')
        if (!context || !source) return
        const size = Math.min(source.naturalWidth, source.naturalHeight) / zoom
        context.fillStyle = '#fff'
        context.fillRect(0, 0, imageSize, imageSize)
        context.drawImage(source, (source.naturalWidth - size) * x / 100, (source.naturalHeight - size) * y / 100,
            size, size, 0, 0, imageSize, imageSize)
    }, [source, zoom, x, y])

    async function load(file: Blob) {
        const request = ++imageRequest.current
        setError('')
        if (!file.size || file.size > 15 * 1024 * 1024) {
            setError('Choose a valid photograph smaller than 15 MB.')
            return
        }
        const url = URL.createObjectURL(file)
        try {
            const image = new Image()
            await new Promise<void>((resolve, reject) => {
                image.onload = () => resolve()
                image.onerror = () => reject(new Error('Photo decoding failed'))
                image.src = url
            })
            if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 48_000_000) {
                throw new Error('Unsupported dimensions')
            }
            if (request !== imageRequest.current) return
            setZoom(1)
            setX(50)
            setY(50)
            clearCropSource()
            cropSourceUrl.current = url
            setSource(image)
        } catch {
            if (request === imageRequest.current) setError('This photo could not be opened. Try a JPEG, PNG or WebP, or take a new photo.')
        } finally { if (cropSourceUrl.current !== url) URL.revokeObjectURL(url) }
    }

    async function startCamera(facingMode: 'user' | 'environment') {
        stopCamera()
        setCamera(false)
        setReady(false)
        setError('')
        const request = cameraRequest.current
        try {
            const next = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facingMode } }, audio: false })
            if (request !== cameraRequest.current) {
                next.getTracks().forEach(track => track.stop())
                return
            }
            stream.current = next
            setCamera(true)
        } catch {
            if (request === cameraRequest.current) setError('Camera unavailable or permission denied. Choose a photo file instead.')
        }
    }

    function capture() {
        const frame = video.current
        if (!frame?.videoWidth || !frame.videoHeight) return
        const frameCanvas = document.createElement('canvas')
        frameCanvas.width = imageSize
        frameCanvas.height = imageSize
        const context = frameCanvas.getContext('2d')
        if (!context) return
        const edge = Math.min(frame.videoWidth,frame.videoHeight)
        context.drawImage(frame,(frame.videoWidth-edge)/2,(frame.videoHeight-edge)/2,edge,edge,0,0,imageSize,imageSize)
        try {
            const jpeg = frameCanvas.toDataURL('image/jpeg', .85).split(',')[1]
            if (!jpeg) throw new Error('Camera image unavailable')
            const bytes = Uint8Array.from(atob(jpeg), character => character.charCodeAt(0))
            onChange(new File([bytes], 'player-registration-photo.jpg', { type:'image/jpeg' }))
            const request = ++imageRequest.current
            clearCropSource()
            setSource(null)

            // The centred photo is already attached to the journey. Keep the
            // full frame for an optional crop while the photo step stays open.
            const fullFrame = document.createElement('canvas')
            const ratio = Math.min(1, 1440 / Math.max(frame.videoWidth, frame.videoHeight))
            fullFrame.width = Math.round(frame.videoWidth * ratio)
            fullFrame.height = Math.round(frame.videoHeight * ratio)
            fullFrame.getContext('2d')?.drawImage(frame, 0, 0, fullFrame.width, fullFrame.height)
            fullFrame.toBlob(blob => { if (blob && request === imageRequest.current) void load(blob) }, 'image/jpeg', .9)
        } catch {
            setError('The camera image could not be saved. Take another photograph or choose a photo file.')
        }
        stopCamera()
        setCamera(false)
    }

    function keep() {
        const request = ++imageRequest.current
        canvas.current?.toBlob(blob => {
            if (request !== imageRequest.current) return
            if (!blob) { setError('The photograph could not be prepared. Choose it again.'); return }
            onChange(new File([blob], 'player-registration-photo.jpg', { type: 'image/jpeg' }))
            clearCropSource()
            setSource(null)
        }, 'image/jpeg', .85)
    }

    return <fieldset className="registration-photo space-y-3 rounded-lg border border-[var(--registration-pending,var(--profile-border,currentColor))] p-3" disabled={disabled}>
        <legend className="font-semibold">Private player photograph (optional)</legend>
        <p className="text-sm text-[var(--registration-progress-muted,var(--profile-muted,#cbd5e1))]">Only authorised club staff can access a submitted photo. Keep this page open until you submit. Refreshing the page clears the draft photograph.</p>
        {error && <p role="alert" className="registration-validation text-red-200">{error}</p>}
        <label className="block">Choose a photo file
            <input type="file" className={input} accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
                onChange={event => {
                    const picker = event.currentTarget
                    const file = picker.files?.[0]
                    if (file) void load(file).finally(() => { if (picker.files?.[0] === file) picker.value = '' })
                }} />
        </label>
        {navigator.mediaDevices?.getUserMedia ? <div className="flex flex-wrap gap-2">
            <button type="button" className={action} onClick={() => void startCamera('user')}>Use front camera or webcam</button>
            <button type="button" className={action} onClick={() => void startCamera('environment')}>Use rear camera</button>
        </div> : <label className="block">Take a photo with your device camera
            <input type="file" className={input} accept="image/*" capture="environment"
                onChange={event => {
                    const picker = event.currentTarget
                    const file = picker.files?.[0]
                    if (file) void load(file).finally(() => { if (picker.files?.[0] === file) picker.value = '' })
                }} />
        </label>}
        {camera && <>
            <video ref={video} autoPlay muted playsInline onLoadedMetadata={() => setReady(true)} className="max-h-72 w-full rounded-lg" />
            <button type="button" className={action} disabled={!ready} onClick={capture}>Take photograph</button>
            <button type="button" className={action} onClick={() => { stopCamera(); setCamera(false) }}>Cancel camera</button>
        </>}
        {source && <div className="space-y-2">
            <canvas ref={canvas} width={imageSize} height={imageSize} aria-label="Crop preview" className="mx-auto w-40 rounded-lg" />
            <label className="block">Zoom<input type="range" min="1" max="3" step=".05" value={zoom} onChange={e => setZoom(Number(e.target.value))} /></label>
            <label className="block">Move horizontally<input type="range" min="0" max="100" value={x} onChange={e => setX(Number(e.target.value))} /></label>
            <label className="block">Move vertically<input type="range" min="0" max="100" value={y} onChange={e => setY(Number(e.target.value))} /></label>
            <button type="button" className={action} onClick={keep}>Use cropped photograph</button>
            <button type="button" className={action} onClick={() => { clearCropSource(); setSource(null) }}>Cancel crop</button>
        </div>}
        {preview && <div className="flex flex-wrap items-center gap-3">
            <img src={preview} alt="Selected player photograph" className="size-20 rounded-lg object-cover" />
            <button type="button" className={action} onClick={() => {
                imageRequest.current++
                clearCropSource()
                setSource(null)
                onChange(null)
            }}>Remove selected photo</button>
        </div>}
    </fieldset>
}
