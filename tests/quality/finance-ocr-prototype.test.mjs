// FIN-UAT-003. Standalone local feasibility check, intentionally outside the production app.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {test} from 'node:test'
import {chromium} from 'playwright'

function suggest(lines) {
    const unique=regex=>{
        const matches=lines.map(line=>regex.exec(line.trim())).filter(Boolean)
        return matches.length===1 ? matches[0] : []
    }
    const [,day,month,year]=unique(/^(\d\d)\/(\d\d)\/(\d{4})$/)
    const date=year && [year,month,day].join('-')
    const [,currency,total]=unique(/^total\s+(GBP|USD|EUR)\s+(\d+\.\d{2})$/i)
    const vat=unique(/^vat\s+(\d+\.\d{2})$/i)[1]
    return {
        Supplier:/^[a-z][a-z &'-]+$/i.test(lines[0]??'') && !/receipt|total|vat/i.test(lines[0]) ? lines[0] : '',
        Date:date && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date) ? date : '',
        Total:total??'', Currency:currency?.toUpperCase()??'',
        VAT:vat && total && Number(vat)<=Number(total) ? vat : '',
        Category:lines.some(line=>/\btraining cones\b/i.test(line))?'Equipment':'',
    }
}

test('FIN-UAT-003 missing, ambiguous or invalid fields stay blank',()=>{
    const unknown=suggest(['RECEIPT','31/02/2026','TOTAL GBP 5.00','TOTAL GBP 6.00'])
    assert.ok(Object.values(unknown).every(v=>v===''))
    assert.equal(suggest(['TOTAL GBP 24.00']).VAT,'')
    assert.equal(suggest(['TOTAL GBP 24.00','VAT 99.00']).VAT,'')
})

test('FIN-UAT-003 Windows OCR synthetic-only review, correction, duplicate and cancellation',{skip:process.platform!=='win32'},async()=>{
    const {png,lines}=JSON.parse(execFileSync('powershell.exe',
        ['-NoProfile','-NonInteractive','-File','tests/quality/finance-ocr-synthetic.ps1'],{encoding:'utf8'}))
    const fields=suggest(lines)
    assert.deepEqual(fields,{Supplier:'EXAMPLE SPORTS',Date:'2026-12-27',Total:'24.00',Currency:'GBP',VAT:'4.00',Category:'Equipment'})
    const digest=createHash('sha256').update(Buffer.from(png,'base64')).digest('hex')
    const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROME})
    try{
        for(const width of [1440,390]){
            const page=await browser.newPage({viewport:{width,height:850}})
            const requests=[]
            await page.route('**/*',route=>{requests.push(route.request().method());return route.abort()})
            await page.setContent(`<style>
                body{background:#08120c;color:white;font:16px system-ui;margin:20px}
                main{max-width:900px;margin:auto;display:grid;gap:20px;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))}
                img{width:100%;border-radius:16px}input:not([type=checkbox]),button{box-sizing:border-box;width:100%;min-height:44px;border-radius:12px;margin:5px 0}
                button{background:#d6fa69;font-weight:bold}
            </style><main><section><h2>Synthetic OCR preview</h2><img alt="Original synthetic scan"></section>
            <section><h2>Review suggestions</h2><p>Confidence unknown. Edit each value or enter it manually. No posting.</p>
            <div id="fields"></div><label><input type="checkbox"> I reviewed the details</label>
            <button disabled>Confirm preview</button><button>Cancel</button><p role="status"></p></section></main>`)
            await page.evaluate(({png,fields,digest})=>{
                document.querySelector('img').src='data:image/png;base64,'+png
                for(const [name,value] of Object.entries(fields)){
                    const label=document.createElement('label'),input=document.createElement('input')
                    label.textContent=name
                    input.value=value
                    input.name=name
                    label.append(input)
                    document.querySelector('#fields').append(label)
                }
                const [confirm,cancel]=document.querySelectorAll('button')
                const check=document.querySelector('[type=checkbox]')
                const status=document.querySelector('[role=status]')
                const seen=new Set()
                check.onchange=()=>{confirm.disabled=!check.checked}
                document.querySelector('#fields').oninput=()=>{confirm.disabled=true;check.checked=false}
                confirm.onclick=()=>{
                    status.textContent=seen.has(digest)?'Possible duplicate':'Preview confirmed'
                    seen.add(digest)
                }
                cancel.onclick=()=>{document.querySelector('main').remove()}
            },{png,fields,digest})
            const confirm=page.getByText('Confirm preview')
            assert.ok(await confirm.isDisabled())
            await page.getByRole('checkbox').check()
            await page.getByLabel('Supplier').fill('Example Sports')
            assert.ok(await confirm.isDisabled())
            await page.getByRole('checkbox').check()
            await confirm.click()
            assert.equal(await page.getByRole('status').innerText(),'Preview confirmed')
            await confirm.click()
            assert.equal(await page.getByRole('status').innerText(),'Possible duplicate')
            assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
            await page.getByText('Cancel').click()
            assert.equal(await page.locator('main').count(),0)
            assert.deepEqual(requests,[])
            await page.close()
        }
    }finally{await browser.close()}
})
