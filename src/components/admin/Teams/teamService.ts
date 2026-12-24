import { supabase } from '../../../lib/supabaseClient'

const bucket = 'team-logos'
const formats: Record<string,string> = {'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}

export async function uploadTeamLogo(organisationId: string,file: File) {
    const extension=formats[file.type]
    if (!extension || !file.size || file.size>5*1024*1024) throw new Error('Choose a PNG, JPEG or WebP logo up to 5 MB.')
    const path=organisationId+'/'+crypto.randomUUID()+'.'+extension
    const {error}=await supabase.storage.from(bucket).upload(path,file,{upsert:false,contentType:file.type})
    if(error) throw new Error(error.message)
    return {path,url:supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl}
}

export async function discardStagedTeamLogo(path:string) {
    return supabase.storage.from(bucket).remove([path])
}
