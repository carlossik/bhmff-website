import { mkdirSync } from 'node:fs'

const artifacts = process.env.THQ_ACCEPTANCE_ARTIFACTS || 'test-results/registration-acceptance'
const browser = process.env.THQ_ACCEPTANCE_BROWSER || 'chromium'
const requested = process.env.THQ_ACCEPTANCE_TAGS || ''
mkdirSync(artifacts, { recursive: true })

export default {
    paths: ['tests/acceptance/registration.feature'],
    import: ['tests/acceptance/registration.steps.ts'],
    tags: [browser === 'webkit' ? 'not @chromium or @webkit' : '', requested].filter(Boolean).map(tag => '(' + tag + ')').join(' and '),
    format: ['progress','html:'+artifacts+'/cucumber.html','json:'+artifacts+'/cucumber.json'],
}
