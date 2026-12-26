import { mkdirSync } from 'node:fs'

const artifacts = process.env.THQ_ACCEPTANCE_ARTIFACTS || 'test-results/registration-acceptance'
const browser = process.env.THQ_ACCEPTANCE_BROWSER || 'chromium'
const requested = process.env.THQ_ACCEPTANCE_TAGS || ''
mkdirSync(artifacts, { recursive: true })

export default {
    paths: ['tests/acceptance/*.feature'],
    import: ['tests/acceptance/*.steps.ts'],
    tags: [process.env.THQ_FINANCE_FIXTURES==='synthetic-080'?'':'not @finance-database',process.env.THQ_LOCAL_BASKETBALL === '1' ? '' : 'not @local-basketball', browser === 'webkit' ? 'not @chromium or @webkit' : browser === 'firefox' ? 'not @chromium or @firefox' : '', process.env.THQ_LOCAL_FULL_STACK === '1' ? '' : 'not @local-api', process.env.THQ_LOCAL_SQUAD_IMPORT === '1' ? '' : 'not @local-squad-import', requested].filter(Boolean).map(tag => '(' + tag + ')').join(' and '),
    format: ['progress','html:'+artifacts+'/cucumber.html','json:'+artifacts+'/cucumber.json'],
}
