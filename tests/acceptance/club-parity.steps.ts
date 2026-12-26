import { When, Then } from '@cucumber/cucumber'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'

function browser(world, file: string) {
    const result = spawnSync(process.execPath, ['--test','tests/quality/'+file+'.browser.test.mjs'],
        {encoding:'utf8', timeout:110000})
    world.attach(JSON.stringify({file,exit:result.status,environment:'synthetic-local'}),'application/json')
    if(result.status !== 0) console.error(result.stdout.slice(-1400))
    assert.equal(result.status,0)
    world.workflowPassed=true
}
When('staff select a team, refine recipients and review cash claims',function(){
    browser(this,'staff-recovery')
})
Then('the scoped club workflow completes without external delivery',function(){
    assert.ok(this.workflowPassed)
})

When('staff schedule recurring training and reconcile availability with attendance',function(){
    browser(this,'club-training')
})

When('a club administrator reviews setup and links four teams',function(){
    browser(this,'club-setup')
})
