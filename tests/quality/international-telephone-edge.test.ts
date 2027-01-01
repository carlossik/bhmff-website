import { parseTelephoneNumber } from '../../supabase/functions/_shared/telephoneNumber.ts'

Deno.test('server normalises valid telephone variants without guessing an unconfigured country', () => {
    for (const input of ['07400 123456', '7400 123456', '+44 7400 123456', '0044 7400 123456']) {
        if (parseTelephoneNumber(input, '44') !== '+447400123456') throw new Error('UK canonicalisation failed')
    }
    if (parseTelephoneNumber('024 123 4567', '233') !== '+233241234567') throw new Error('Ghana canonicalisation failed')
    if (parseTelephoneNumber('07400123456') !== null) throw new Error('National input requires a configured plan')
    if (parseTelephoneNumber('+447700900001') !== null) throw new Error('Reserved number accepted')
    if (parseTelephoneNumber('+44 7400 123456 ext. 12') !== null) throw new Error('Extension accepted')
})
