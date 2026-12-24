export function resolveClubBranding({name,crest,override,primaryColour}: {
    name?:string; crest?:string | null; override?:string | null; primaryColour?:string | null
}) {
    const accent=primaryColour && /^#[0-9a-f]{6}$/i.test(primaryColour) ? primaryColour : '#a3e635'
    const [red,green,blue]=[1,3,5].map(offset=>{
        const channel=parseInt(accent.slice(offset,offset+2),16)/255
        return channel<=0.04045 ? channel/12.92 : ((channel+0.055)/1.055)**2.4
    })
    const luminance=red*0.2126+green*0.7152+blue*0.0722
    const initials=(name ?? '').trim().split(/\s+/).filter(Boolean).slice(0,2).map(word=>Array.from(word)[0].toUpperCase()).join('')
    return {image:override || crest || null,initials,accent,onAccent:luminance>0.179?'#000000':'#ffffff'}
}
