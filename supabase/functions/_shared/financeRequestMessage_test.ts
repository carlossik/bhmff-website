import assert from 'node:assert/strict'
import {financeRequestMessage} from './financeRequestMessage.ts'

Deno.test('FIN-008 private email preview contains one internal route and no dispatch authority',()=>{
    const input={issue:crypto.randomUUID(),club:'Sample & Co',title:'<img src=x>',player:'Player',
        reference:'THQ-1234567890ABCDEF',due:'2027-01-05',amount:35,currency:'GBP'}
    const msg=financeRequestMessage(input)
    assert.equal(msg.dispatchEnabled,false)
    assert.equal(msg.path,'/finance/request#'+input.issue)
    assert.equal(msg.html.match(/href=/g)?.length,1)
    assert.ok(!msg.html.includes('<img') && msg.html.includes('Sample &amp; Co'))
    assert.ok(msg.text.includes('5 January 2027') && msg.text.includes('35.00'))
    assert.throws(()=>financeRequestMessage({...input,issue:'https://bank.example'}))
    assert.throws(()=>financeRequestMessage({...input,amount:0}))
})
