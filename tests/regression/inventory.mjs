import {readFileSync,readdirSync} from 'node:fs'
import {generateMessages} from '@cucumber/gherkin'
import {IdGenerator} from '@cucumber/messages'
import {parse} from '@cucumber/tag-expressions'

export function inventory(checks){
    const files=readdirSync('tests/acceptance',{recursive:true}).filter(f=>f.endsWith('.feature')).sort()
    const groups=checks.filter(c=>c.type==='cucumber')
    const scenarios=[]
    for (const path of files) {
        const uri='tests/acceptance/'+path.replaceAll('\\','/')
        const envelopes=generateMessages(readFileSync(uri,'utf8'),uri,'text/x.cucumber.gherkin+plain',{
            newId:IdGenerator.incrementing(),includePickles:true,includeGherkinDocument:true})
        if(envelopes.some(e=>e.parseError)||!envelopes.some(e=>e.pickle))throw Error('Invalid or empty feature '+uri)
        for (const {pickle:p} of envelopes.filter(e=>e.pickle)){
            const tags=p.tags.map(t=>t.name)
            const matches=groups.filter(c=>parse(c.target).evaluate(tags))
            const id=uri+':'+p.location.line
            if(matches.filter(c=>!c.browser||c.browser==='chromium').length!==1)throw Error('Missing or overlapping group for '+id)
            scenarios.push({id,name:p.name,tags,groups:matches.map(c=>c.id)})
        }
    }
    for(const c of groups)if(!scenarios.some(s=>s.groups.includes(c.id)))throw Error('Empty selection '+c.id)
    return {files,scenarios}
}

export function cucumberResult(json,expected,code){
    const observed=new Map()
    for(const feature of json){
        for(const item of feature.elements??[]){
            if(item.type==='background')continue
            const id=feature.uri.replaceAll('\\','/').replace(/^.*?tests\/acceptance\//,'tests/acceptance/')+':'+item.line
            const steps=(item.steps??[]).map(s=>s.result?.status??'unknown')
            if(observed.has(id)||!expected.some(s=>s.id===id))throw Error('Unexpected or duplicate scenario '+id)
            const status=steps.some(s=>!['passed','skipped'].includes(s))?'failed':!steps.length?'blocked':steps.includes('skipped')?'skipped':'passed'
            observed.set(id,{id,name:item.name,status,steps})
        }
    }
    const cases=expected.map(s=>observed.get(s.id)??{id:s.id,name:s.name,status:'unexecuted'})
    const status=code!==0||cases.some(c=>c.status==='failed')?'failed':
        cases.some(c=>['blocked','unexecuted'].includes(c.status))?'blocked':cases.some(c=>c.status==='skipped')?'skipped':'passed'
    return {status,cases,...(status==='passed'?{}:{reason:'Check scenario or hook results and missing cases'})}
}
