import { When, Then } from '@cucumber/cucumber'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

When('local basketball accounts exercise the competition and scoring workflow',function(){
    assert.equal(process.env.THQ_LOCAL_BASKETBALL,'1')
    const fcfs=process.env.API_URL==='http://127.0.0.1:59321'
    const isolated=process.env.API_URL==='http://127.0.0.1:60321'
    const mode=isolated?['--isolated-local']:fcfs?['--fcfs-local']:[]
    const run=spawnSync(process.execPath,['tests/multi-sport-auth.cjs','--browser',...mode],
        {encoding:'utf8',timeout:125000})
    if (run.status !== 0) {
        const detail=(run.error?.message ?? run.stderr?.trim() ?? 'No subprocess output')
            .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[mailbox]')
            .replace(/[\w.-]{32,}/g,'[redacted]')
            .slice(0,1000)
        this.attach(detail,'text/plain')
        throw new Error('Local Basketball journey failed: '+detail)
    }
    const evidence={
        status:run.status,
        widths:[390,1366].filter(w=>run.stdout?.includes('Local basketball browser passed '+w)),
        disabled:run.stdout?.includes('Pilot off, unpublished and history preserved')
    }
    this.attach(JSON.stringify(evidence),'application/json')
    this.basketball=evidence
})
Then('both viewport journeys pass and disabling the pilot retains history',function(){
    assert.deepEqual(this.basketball,{status:0,widths:[390,1366],disabled:true})
})
