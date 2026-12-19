import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'
const source = await readFile(new URL('../../src/services/clubSquadImport.ts', import.meta.url), 'utf8')
const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText
const { reviewSquadImport } = await import('data:text/javascript,' + encodeURIComponent(output))

function player(values = {}) {
    return { first_name: 'Alex', last_name: 'Morgan', email: '', guardian_name: '', guardian_email: '', guardian_phone: '', ...values }
}

test('squad dry run reports existing players, duplicates and unverified guardians without modifying input', () => {
    const rows = [player(), player({ first_name: ' alex ' }), player({ first_name: 'Sam', guardian_email: 'guardian@example.invalid' })]
    const original = structuredClone(rows)
    const review = reviewSquadImport(rows, [player({ first_name: 'ALEX' })])
    assert.match(review[0].issues.join(' '), /existing player/)
    assert.match(review[1].issues.join(' '), /duplicate in this file/)
    assert.match(review[2].issues.join(' '), /verified linking/)
    assert.deepEqual(rows, original)
})

test('squad dry run preserves fields and accepts a clean row', () => {
    const row = player({ phone: '+447700900123' })
    const [entry] = reviewSquadImport([row], [])
    assert.equal(entry.rowNumber, 2)
    assert.equal(entry.row.phone, row.phone)
    assert.deepEqual(entry.issues, [])
})
