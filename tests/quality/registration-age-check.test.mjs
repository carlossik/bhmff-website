import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registrationAgeCheck } from '../../src/pages/public/registrationAgeCheck.ts'

test('registration age uses inclusive bounds and whole calendar birthdays', () => {
    const policy = { minimumAge: 16, maximumAge: 17, ageCutoff: '2026-08-31' }
    for (const [dob, discrepant] of [
        ['2008-08-31',true], ['2008-09-01',false], ['2009-08-31',false],
        ['2010-08-31',false], ['2010-09-01',true], ['2026-09-01',true],
    ]) assert.equal(registrationAgeCheck(dob,policy).discrepant,discrepant,dob)
    assert.equal(registrationAgeCheck('2008-02-29',{minimumAge:18,ageCutoff:'2026-02-28'}).discrepant,true)
    assert.equal(registrationAgeCheck('2008-02-29',{minimumAge:18,ageCutoff:'2026-03-01'}).discrepant,false)
    assert.equal(registrationAgeCheck('2010-08-31',{}),null)
})
