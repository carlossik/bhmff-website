import {Given,When,Then} from '@cucumber/cucumber'
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'

Given('a disposable Finance database with synthetic authorised staff',function(){
    assert.equal(process.env.THQ_FINANCE_FIXTURES,'synthetic-080')
})
function exercise(file:string){
    const result=spawnSync('docker',['exec','-i','supabase_db_thq-rec-auth-080','psql','-XqAt','-U','supabase_admin','-d','postgres','-v','ON_ERROR_STOP=1'],
        {input:readFileSync('tests/quality/finance-'+file+'.sql'),encoding:'utf8',timeout:30000})
    assert.equal(result.status,0,'Local fixture failed: '+file+' '+result.stderr?.split('\n')[0].slice(0,120))
    return result.stdout.trim()
}
When('the Finance acceptance fixture exercises destination review',function(){this.resultText=exercise('destinations')})
Then('independent review, tenant protection and immutable history hold',function(){assert.equal(this.resultText,'FIN-003/004 passed')})
When('the Finance acceptance fixture rotates a private request',function(){this.resultText=exercise('private-requests')})
Then('stale links, revoked readers and a changed balance cannot bypass review',function(){assert.equal(this.resultText,'FIN-005/006/010 passed')})
When('staff read an existing payment request repeatedly',function(){this.resultText=exercise('preview-readonly')})
Then('the database records zero writes to messages, payments and Finance',function(){
    assert.match(this.resultText,/messages 0, payments 0, financial writes 0, all public writes 0$/)
})
