import { Resvg } from '@resvg/resvg-js'
import { createRequire } from 'node:module'

const fontFile=createRequire(import.meta.url).resolve('@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf')
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const colour=(value,fallback)=>/^#[0-9a-f]{6}$/i.test(value ?? '')?value:fallback
const escape=value=>String(value).replace(/[<>&"']/g,char=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[char]))
const short=(value,max)=>Array.from(String(value ?? '')).length>max?Array.from(String(value)).slice(0,max-1).join('')+'…':String(value ?? '')
const logoLimit=1024*1024

async function crestData(value,backend) {
    if(!value) return null
    try {
        const url=new URL(value)
        if (url.protocol!=='https:' || url.origin!==new URL(backend).origin ||
            !/^\/storage\/v1\/object\/public\/(organisation-assets|club-logos)\//.test(url.pathname) ||
            url.search || url.hash) return null
        const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(2000)})
        const format=response.headers.get('content-type')?.split(';')[0]
        if(!response.ok || !response.body || !['image/jpeg','image/png','image/webp'].includes(format) ||
            Number(response.headers.get('content-length'))>logoLimit) return null
        const reader=response.body.getReader()
        const chunks=[]
        let size=0
        for(;;) {
            const {value,done}=await reader.read()
            if(done) break
            size+=value.byteLength
            if(size>logoLimit){await reader.cancel();return null}
            chunks.push(Buffer.from(value))
        }
        return 'data:'+format+';base64,'+Buffer.concat(chunks).toString('base64')
    } catch { return null }
}

export function renderRegistrationShareCard(preview,crest=null) {
    const primary=colour(preview.primaryColour,'#0f766e')
    const secondary=colour(preview.secondaryColour,'#0b140e')
    const club=short(preview.club,54)
    const initial=String(preview.club).trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0] ?? '').join('').toUpperCase()
    const details=short([preview.team,preview.season].filter(Boolean).join(' · '),72)
    const crestImage=crest && /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(crest)
        ? '<image href="'+crest+'" x="538" y="66" width="124" height="124" preserveAspectRatio="xMidYMid meet"/>'
        : '<circle cx="600" cy="128" r="62" fill="'+primary+'"/><text x="600" y="144" font-size="46">'+escape(initial)+'</text>'
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">'
      +'<rect width="1200" height="630" fill="'+secondary+'"/><rect width="1200" height="20" fill="'+primary+'"/>'
      +'<rect x="56" y="47" width="1088" height="536" rx="30" fill="#0b140e"/>'
      +'<g text-anchor="middle" fill="#f5f7f5" font-family="Inter" font-weight="700">'+crestImage
      +'<text x="600" y="276" font-size="'+(club.length>31?33:48)+'">'+escape(club)+'</text>'
      +'<text x="600" y="352" font-size="33">Player registration</text>'
      +'<text x="600" y="415" font-size="'+(details.length>48?23:28)+'" fill="#cbd5d1">'+escape(details)+'</text>'
      +'<text x="600" y="525" font-size="20" fill="#aabcaf">Powered by TournamentHQ</text></g></svg>'
    return new Resvg(svg,{font:{fontFiles:[fontFile],loadSystemFonts:false,defaultFontFamily:'Inter'}}).render().asPng()
}

export default async function handler(request) {
    if(request.method!=='GET' && request.method!=='HEAD') return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}})
    const id=new URL(request.url).searchParams.get('ref')
    if(!id || !uuid.test(id)) return new Response(null,{status:404})
    const backend=(process.env.THQ_SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/+$/,'')
    const key=process.env.THQ_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
    if(!backend || !key) return new Response(null,{status:503})
    try {
        const result=await fetch(backend+'/rest/v1/rpc/get_registration_share_preview',{
            method:'POST',signal:AbortSignal.timeout(2500),
            headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},
            body:JSON.stringify({p_link:id}),
        })
        const preview=result.ok?await result.json():null
        if(!preview?.club) return new Response(null,{status:404})
        let image=null
        if(request.method==='GET') {
            const crest=await crestData(preview.crest,backend)
            try { image=renderRegistrationShareCard(preview,crest) }
            catch {
                if(!crest) throw new Error('Unable to render registration card.')
                image=renderRegistrationShareCard(preview)
            }
        }
        return new Response(image,{headers:{'Content-Type':'image/png','Cache-Control':'public, max-age=300',
            'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}})
    } catch { return new Response(null,{status:503}) }
}
