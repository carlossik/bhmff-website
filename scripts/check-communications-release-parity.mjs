import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const directory = process.argv[2]
if (!directory) throw new Error('Supply the functions directory from a fresh, read-only Communications download.')
const manifest = JSON.parse(readFileSync(new URL('../tests/quality/communications-v94-parity.json', import.meta.url), 'utf8'))
const files = readdirSync(directory,{recursive:true,withFileTypes:true})
    .filter(item=>item.isFile() && item.name.endsWith('.ts'))
if (files.length!==Object.keys(manifest.files).length) throw new Error('Production function source inventory changed. Reconcile before release.')
for (const [name,expected] of Object.entries(manifest.files)) {
    const source = readFileSync(join(directory,name))
    if (createHash('sha256').update(source).digest('hex') !== expected) {
        throw new Error('Production function source changed: '+name)
    }
}
console.log('Production bundle matches the reviewed Communications v'+manifest.liveVersion+' inventory.')
