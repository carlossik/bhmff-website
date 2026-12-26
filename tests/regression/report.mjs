import {coverage} from './coverage.mjs'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {buildMultiSportReport} from '../quality/multi-sport-report.mjs'
const xml=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
export function report(dir,meta,catalogue,results,plan={files:[],scenarios:[]}){
    const sports=['football','basketball'].map(id=>({id,supported:true,releaseApproved:false}))
    const quality=buildMultiSportReport({catalogue,results,sports})
    const checks=quality.checks.map(c=>({...c,...results.find(r=>r.id===c.id)}))
    const counts=quality.overall.counts
    const tag=c=>c.status==='passed'?'':c.status==='failed'?'failure':c.status==='blocked'?'error':'skipped'
    const save=(file,data)=>writeFileSync(join(dir,file),data)
    const executions=plan.scenarios.flatMap(s=>s.groups.map(group=>{
        const c=checks.find(c=>c.id===group)
        const test=c?.cases?.find(t=>t.id===s.id)
        return {id:s.id,name:s.name,group,browser:c?.browser??'default',requirement:c?.requirement,
            status:test?.status??(c?.status==='blocked'?'blocked':'unexecuted'),steps:test?.steps??[]}
    }))
    const tally=list=>Object.fromEntries(['passed','failed','blocked','skipped','unexecuted'].map(k=>[k,list.filter(v=>v.status===k).length]))
    const cucumber={features:plan.files.length,scenarios:plan.scenarios.length,planned:executions.length,
        executed:executions.filter(s=>s.steps.length>0).length,counts:tally(executions),executions}
    const byType={}
    for(const c of checks){
        const row=byType[c.type]??={groups:0,durationMs:0,reportedTests:{}}
        row.groups++
        row.durationMs+=c.ms??0
        for(const [k,n] of Object.entries(c.tests??{}))row.reportedTests[k]=(row.reportedTests[k]??0)+n
    }
    const durationMs=checks.reduce((sum,c)=>sum+(c.ms||0),0)
    const scope=coverage(checks)
    save('coverage.json',JSON.stringify(scope,null,2))
    save('matrix.json',JSON.stringify({meta,durationMs,cucumber,byType,scope,...quality,checks},null,2))
    save('scenarios.json',JSON.stringify(cucumber,null,2))
    const props=Object.entries({...meta,...counts}).map(([k,v])=>'<property name="'+xml(k)+'" value="'+xml(v)+'"/>').join('')
    save('junit.xml','<?xml version="1.0" encoding="UTF-8"?><testsuite name="TournamentHQ" tests="'+checks.length+'" failures="'+counts.failed+'" errors="'+counts.blocked+'" skipped="'+(counts.skipped+counts.unexecuted)+'"><properties>'+props+'</properties>'+checks.map(c=>
        '<testcase classname="'+xml(c.module)+'" name="'+xml(c.id+' '+c.requirement)+'" time="'+((c.ms||0)/1000)+'">'+(tag(c)?'<'+tag(c)+' type="'+c.status+'" message="'+xml(c.reason||c.status)+'"/>':'')+'</testcase>').join('')+'</testsuite>')
    save('index.html','<!doctype html><meta charset=utf-8><title>TournamentHQ regression</title><style>body{font:15px system-ui;background:#071510;color:#edf6ef;margin:4%}table{width:100%;text-align:left}td,th{padding:10px;border-bottom:1px solid #35534a}.passed{color:#84efaf}.blocked,.failed{color:#ffad85}a{color:#d4fc74}</style><h1>TournamentHQ · Regression evidence</h1><p>'+xml(Object.values(meta).join(' · '))+'</p><p>'+xml(Object.entries(counts).map(x=>x.join(' ')).join(' · '))+'</p><p>Cucumber · '+cucumber.features+' features · '+cucumber.scenarios+' scenarios · '+cucumber.executed+' of '+cucumber.planned+' executions · '+xml(Object.entries(cucumber.counts).map(pair=>pair.join(' ')).join(' · '))+'</p><p><a href="coverage.json">Requirement links and test inventory</a> &middot; '+scope.review.length+' of '+scope.trackedTestFiles+' tracked test files need indirect coverage review.</p><a href="scenarios.json">Scenario results</a><table><tr><th>Requirement<th>Check<th>Outcome<th>Seconds<th>Scope or exception</tr>'+checks.map(c=>'<tr><td>'+xml(c.requirement)+'<td>'+xml(c.id+' · '+c.module)+'<td class="'+c.status+'">'+c.status+'<td>'+((c.ms||0)/1000).toFixed(1)+'<td>'+xml(c.reason||c.gate||'synthetic')+'</tr>').join('')+'</table>')
    return counts
}
