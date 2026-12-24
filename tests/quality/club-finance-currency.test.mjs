import assert from 'node:assert/strict'
import { test } from 'node:test'
import { currencyCode, formatCurrency, singleCurrency, toMinorUnits } from '../../supabase/functions/_shared/currency.ts'

test('historical currency controls display independently of the viewer locale', () => {
    assert.match(formatCurrency(50, 'GBP', 'en-GB'), /£50\.00/)
    assert.match(formatCurrency(50, 'GBP', 'en-US'), /£50\.00/)
    assert.match(formatCurrency(50, 'GHS', 'en-GB'), /GHS.*50\.00/)
    assert.match(formatCurrency(50.25, 'JPY', 'en-GB'), /50\.25/)
    assert.equal(currencyCode(' ngn '), 'NGN')
    assert.throws(() => currencyCode('ZZZ'), RangeError)
})

test('synthetic minor units cover GBP, GHS, NGN, JPY and a three-decimal ISO currency', () => {
    for (const code of ['GBP', 'GHS', 'NGN']) assert.equal(toMinorUnits(12.34, code), 1234)
    assert.equal(toMinorUnits(500, 'JPY'), 500)
    assert.equal(toMinorUnits(1.234, 'KWD'), 1234)
    assert.throws(() => toMinorUnits(1.234, 'KWD', 2), RangeError)
    assert.throws(() => toMinorUnits(500.01, 'JPY'), RangeError)
    assert.throws(() => toMinorUnits(Infinity, 'GBP'), RangeError)
})

test('mixed currencies have no single aggregate currency', () => {
    assert.equal(singleCurrency(['GHS', 'GHS'], 'GBP'), 'GHS')
    assert.throws(() => singleCurrency(['GBP', 'NGN'], 'GBP'), /multiple currencies/)
})
