import assert from 'node:assert/strict'
import { assessCustomerBilling } from '../../supabase/functions/_shared/whatsapp/billingConfirmation.ts'

Deno.test('billing confirmation accepts a verified customer with limited messaging and fails closed for payment restrictions', () => {
    const evidence = {
        funding: 'unverified', assignment: 'found', tasks: ['MESSAGING'],
        accountHealth: 'LIMITED', senderHealth: 'LIMITED',
        credential: { valid: true, appMatches: true, grantedScopes: ['whatsapp_business_management', 'whatsapp_business_messaging'],
            granularManagement: 'matched', granularMessaging: 'matched' },
        accountHealthErrors: [{ code: 141010 }], senderHealthErrors: [],
    }
    assert.deepEqual(assessCustomerBilling(evidence), { canConfirm: true, paymentRestriction: false })
    assert.deepEqual(assessCustomerBilling({ ...evidence, accountHealthErrors: [{ code: 141006 }] }),
        { canConfirm: false, paymentRestriction: true })
    assert.equal(assessCustomerBilling({ ...evidence, senderHealthErrors: [{ code: 123, description: 'Outstanding balance' }] }).paymentRestriction, true)
    for (const override of [{ senderHealth: 'UNVERIFIED' }, { funding: 'linked' }, { tasks: [] },
        { credential: { ...evidence.credential, granularMessaging: 'not_matched' } }]) {
        assert.equal(assessCustomerBilling({ ...evidence, ...override }).canConfirm, false)
    }
})