import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseTelephone, resolveTelephoneCountry } from '../../src/lib/telephone.ts'
import { hasInternationalTelephoneShape } from '../../supabase/functions/_shared/internationalTelephone.ts'
import region from '../../netlify/functions/telephone-region.mjs'

test('country suggestion follows preference, saved number, hosting, browser, club and fallback', () => {
    const options = {number:'+233241234567',approximate:'NG',locales:['en-GB'],organisation:'IE',fallback:'US'}
    assert.equal(resolveTelephoneCountry({...options,preferred:'CA'}),'CA')
    assert.equal(resolveTelephoneCountry(options),'GH')
    assert.equal(resolveTelephoneCountry({...options,number:undefined}),'NG')
    assert.equal(resolveTelephoneCountry({...options,number:undefined,approximate:undefined}),'GB')
    assert.equal(resolveTelephoneCountry({locales:['en'],organisation:'IE',fallback:'US'}),'IE')
    assert.equal(resolveTelephoneCountry({locales:['en'],organisation:'United Kingdom'}),'GB')
    assert.equal(resolveTelephoneCountry({fallback:'US'}),'US')
})

test('national trunks, shared calling codes and international pastes are canonical', () => {
    assert.equal(parseTelephone('07400 123456','GB')?.number,'+447400123456')
    assert.equal(parseTelephone('7400 123456','GB')?.number,'+447400123456')
    assert.equal(parseTelephone('+44 7400 123456','GH')?.number,'+447400123456')
    assert.equal(parseTelephone('024 123 4567','GH')?.number,'+233241234567')
    assert.equal(parseTelephone('0802 123 4567','NG')?.number,'+2348021234567')
    assert.equal(parseTelephone('00233 24 123 4567','GB')?.number,'+233241234567')
    assert.equal(parseTelephone('+1 416 234 5678','US')?.country,'CA')
    assert.equal(parseTelephone('0241234567'),undefined)
    assert.equal(parseTelephone('+6903101')?.number,'+6903101')
    assert.equal(hasInternationalTelephoneShape('+6903101'),true)
    assert.equal(hasInternationalTelephoneShape('+12345'),false)
    assert.equal(hasInternationalTelephoneShape('+44 7400123456'),false)
    assert.equal(parseTelephone('000','NG'),undefined)
    assert.equal(parseTelephone('Call +233 24 123 4567'),undefined)
})

test('hosting adapter uses only trusted country code and disables caching', async () => {
    const request = new Request('https://example.invalid?country=NG', {headers:{'X-Country':'NG'}})
    const result = region(request,{geo:{country:{code:'GH'},city:'Example',latitude:1}})
    assert.deepEqual(await result.json(),{country:'GH'})
    assert.equal(result.headers.get('cache-control'),'private, no-store')
    assert.deepEqual(await region(request,{}).json(),{country:null})
})
