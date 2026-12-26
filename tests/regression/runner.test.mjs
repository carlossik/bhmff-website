import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {report} from './report.mjs'
import {withEvidence} from './evidence.mjs'
import catalogue from './catalogue.mjs'

test('partial runs never imply release acceptance and JUnit preserves blocked vs skipped',()=>{
    const dir=mkdtempSync(join(tmpdir(),'thq-report-'))
    const state=['passed','failed','skipped','blocked']
    const summary=report(dir,{commit:'synthetic',environment:'local'},catalogue,state.map((status,i)=>({id:catalogue[i].id,status})))
    assert.equal(summary.unexecuted,catalogue.length-4)
    const xml=readFileSync(join(dir,'junit.xml'),'utf8')
    for(const tag of ['failure type="failed"','skipped type="skipped"','error type="blocked"','skipped type="unexecuted"'])assert.ok(xml.includes(tag))
    assert.equal(JSON.parse(readFileSync(join(dir,'matrix.json'),'utf8')).readiness,'blocked')
})
test('synthetic failure retains a screenshot and trace before page close',async()=>{
    const dir=mkdtempSync(join(tmpdir(),'thq-evidence-'))
    const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROME})
    const original=process.env.THQ_SYNTHETIC_EVIDENCE
    try{
        const page=await browser.newPage()
        process.env.THQ_SYNTHETIC_EVIDENCE=dir
        await assert.rejects(withEvidence(page,'failure',async()=>{
            await page.setContent('<h1>Local fixture</h1>')
            throw Error('Synthetic assertion')
        }),/Synthetic assertion/)
        for(const ext of ['png','zip'])assert.ok(statSync(join(dir,'failure.'+ext)).size>0)
    }finally{
        if(original===undefined)delete process.env.THQ_SYNTHETIC_EVIDENCE
        else process.env.THQ_SYNTHETIC_EVIDENCE=original
        await browser.close()
    }
})

import {inventory,cucumberResult} from './inventory.mjs'
test('Every outline row maps once and missing or non-passing steps block acceptance',()=>{
    const plan=inventory(catalogue)
    assert.equal(plan.scenarios.filter(s=>s.groups.includes('roles')).length,2)
    assert.throws(()=>inventory(catalogue.filter(c=>c.id!=='basketball')),/Missing/)
    assert.throws(()=>inventory([...catalogue,catalogue.find(c=>c.id==='roles')]),/overlapping/)
    const example=[{id:'tests/acceptance/demo.feature:3',name:'Sample'}]
    const output=status=>[{uri:'tests/acceptance/demo.feature',elements:[{line:3,name:'Sample',steps:[{result:{status}}]}]}]
    for(const status of ['ambiguous','pending','undefined','failed','skipped']){
        assert.notEqual(cucumberResult(output(status),example,0).status,'passed')
    }
    assert.equal(cucumberResult([],example,0).status,'blocked')
    assert.equal(cucumberResult(output('passed'),example,1).status,'failed')
    assert.equal(cucumberResult(output('passed'),example,0).status,'passed')
})

import {coverage} from './coverage.mjs'
test('owner report IDs are unique and check groups resolve without counting indirect coverage',()=>{
    const scope=coverage(catalogue)
    for(let i=1;i<=10;i++) assert.ok(scope.linked['CR-'+String(i).padStart(3,'0')].length)
    assert.ok(scope.linked['FIN-005'].includes('finance-db'))
    assert.ok(!scope.review.includes('tests/quality/parent-registration.browser.test.mjs'))
    assert.throws(()=>coverage([{id:'broken',requirement:'CR-999'}]),/Unknown requirement/)
})
