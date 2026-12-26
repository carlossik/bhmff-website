import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {buildMultiSportReport} from '../quality/multi-sport-report.mjs'
const xml=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
export function report(dir,meta,catalogue,results){
    const sports=['football','basketball'].map(id=>({id,supported:true,releaseApproved:false}))
    const quality=buildMultiSportReport({catalogue,results,sports})
    const checks=quality.checks.map(c=>({...c,...results.find(r=>r.id===c.id)}))
    const counts=quality.overall.counts
    const tag=c=>c.status==='passed'?'':c.status==='failed'?'failure':c.status==='blocked'?'error':'skipped'
    const save=(file,data)=>writeFileSync(join(dir,file),data)
    save('matrix.json',JSON.stringify({meta,...quality,checks},null,2))
    const props=Object.entries({...meta,...counts}).map(([k,v])=>'<property name="'+xml(k)+'" value="'+xml(v)+'"/>').join('')
    save('junit.xml','<?xml version="1.0" encoding="UTF-8"?><testsuite name="TournamentHQ" tests="'+checks.length+'" failures="'+counts.failed+'" errors="'+counts.blocked+'" skipped="'+(counts.skipped+counts.unexecuted)+'"><properties>'+props+'</properties>'+checks.map(c=>
        '<testcase classname="'+xml(c.module)+'" name="'+xml(c.id+' '+c.requirement)+'" time="'+((c.ms||0)/1000)+'">'+(tag(c)?'<'+tag(c)+' type="'+c.status+'" message="'+xml(c.reason||c.status)+'"/>':'')+'</testcase>').join('')+'</testsuite>')
    save('index.html','<!doctype html><meta charset=utf-8><title>TournamentHQ regression</title><style>body{font:15px system-ui;background:#071510;color:#edf6ef;margin:4%}table{width:100%;text-align:left}td,th{padding:10px;border-bottom:1px solid #35534a}.passed{color:#84efaf}.blocked,.failed{color:#ffad85}a{color:#d4fc74}</style><h1>TournamentHQ · Regression evidence</h1><p>'+xml(Object.values(meta).join(' · '))+'</p><p>'+xml(Object.entries(counts).map(x=>x.join(' ')).join(' · '))+'</p><table><tr><th>Requirement<th>Check<th>Outcome<th>Seconds<th>Scope or exception</tr>'+checks.map(c=>'<tr><td>'+xml(c.requirement)+'<td>'+xml(c.id+' · '+c.module)+'<td class="'+c.status+'">'+c.status+'<td>'+((c.ms||0)/1000).toFixed(1)+'<td>'+xml(c.reason||c.gate||'synthetic')+'</tr>').join('')+'</table>')
    return counts
}
