import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'

// Only for isolated, synthetic fixtures. Never trace credential-bearing Auth sessions.
export async function withEvidence(page,id,run){
    const dir=process.env.THQ_SYNTHETIC_EVIDENCE
    if(!dir)return run()
    await mkdir(dir,{recursive:true})
    const trace=page.context().tracing
    await trace.start({screenshots:true,snapshots:true,sources:false})
    let failed=false
    try{return await run()}
    catch(error){
        failed=true
        await page.screenshot({path:join(dir,id+'.png'),timeout:4000}).catch(()=>{})
        throw error
    }finally{
        await trace.stop(failed?{path:join(dir,id+'.zip')}:{}).catch(()=>{})
    }
}
