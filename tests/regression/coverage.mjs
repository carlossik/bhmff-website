import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'

// Count tracked paths only. A Cucumber step can exercise a module indirectly.
export function coverage(checks) {
    const ids=readFileSync('docs/readiness-requirements.csv','utf8').trimEnd().split(/\r?\n/).slice(1).map(line=>line.split(',')[0])
    if(new Set(ids).size!==ids.length) throw Error('Duplicate requirement ID')
    const tracked=execFileSync('git',['ls-files','-z','tests','supabase/functions'],{encoding:'utf8'}).split('\0')
        .filter(path=>/(?:\.test|_test|\.browser)\.[cm]?[jt]sx?$/.test(path))
    const direct=new Set(checks.flatMap(c=>c.target))
    const review=tracked.filter(path=>!direct.has(path))
    const linked=Object.fromEntries(ids.map(id=>[id,[]]))
    for(const c of checks){
        for(const [,prefix,series] of c.requirement.matchAll(/([A-Z]+)-(\d+(?:[–/]\d+)*)/g)){
            for(const range of series.split('/')){
                const [start,end=start]=range.split('–')
                for(let n=Number(start);n<=Number(end);n++){
                    const id=prefix+'-'+String(n).padStart(start.length,'0')
                    if(!linked[id])throw Error('Unknown requirement '+id+' in '+c.id)
                    linked[id].push(c.id)
                }
            }
        }
    }
    return {trackedTestFiles:tracked.length,review,linked,withoutDirectGroup:ids.filter(id=>!linked[id].length)}
}
