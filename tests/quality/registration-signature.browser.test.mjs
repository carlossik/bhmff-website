import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { resolve } from 'node:path'

test('UAT-014 and UAT-015 keep headings inset and support three signature methods', async () => {
    const server=await createServer({server:{host:'127.0.0.1',port:0},logLevel:'error',plugins:[{
        name:'registration-signature-fixture',
        resolveId(id) { return id==='/__signature.tsx'?'\0signature-fixture':undefined },
        load(id) {
            if (id!=='\0signature-fixture') return
            return [
                "import {createElement as h,useState} from 'react'",
                "import {createRoot} from 'react-dom/client'",
                "import {RegistrationSignature} from '/src/pages/public/RegistrationSignature'",
                "import {RegistrationAddressFields,emptyRegistrationAddress} from '/src/pages/public/RegistrationAddressFields'",
                "import '/src/styles.css'",
                "import '/src/pages/public/registrationWizard.css'",
                "function Fixture(){const [method,onMethod]=useState('type');const [name,onName]=useState('');const [image,onImage]=useState(null);const [address,onChange]=useState(emptyRegistrationAddress());return h('main',{className:'registration-wizard'},h(RegistrationAddressFields,{label:'Parent or guardian address',address,onChange,field:'block'}),h(RegistrationSignature,{method,onMethod,name,onName,image,onImage,label:'Signatory name',field:'block'}),h('output',{'data-testid':'signed'},name.trim()&&(method==='type'||image)?'Ready':'Incomplete'))}",
                "createRoot(document.getElementById('root')).render(h('div',null,h(Fixture),h('div',{id:'admin',style:{'--thq-admin-surface':'#17291c','--thq-admin-text':'#f5f7f5'}},h(RegistrationAddressFields,{label:'Staff residential address',address:emptyRegistrationAddress(),onChange:()=>{},field:'block'}))))",
            ].join('\n')
        },
        configureServer(vite) {
            vite.middlewares.use('/__signature-test',async (_req,res)=>{
                res.setHeader('Content-Type','text/html')
                res.end(await vite.transformIndexHtml('/__signature-test','<meta name="viewport" content="width=device-width"><div id="root"></div><script type="module" src="/__signature.tsx"></script>'))
            })
        },
    }]})
    let browser
    try {
        await server.listen()
        browser=await chromium.launch()
        const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true})
        await page.goto('http://127.0.0.1:'+server.httpServer.address().port+'/__signature-test',{waitUntil:'domcontentloaded'})
        const legend=page.getByText('Parent or guardian address',{exact:true})
        for (const width of [390,768,1280]) {
            await page.setViewportSize({width,height:900})
            const heading=await legend.boundingBox()
            const card=await page.locator('.registration-wizard .registration-address-fields').boundingBox()
            assert.ok(heading && card)
            assert.ok(heading.x>card.x && heading.y>card.y && heading.x+heading.width<card.x+card.width)
        }
        const staffAddress = page.locator('#admin .registration-address-fields')
        assert.deepEqual(await staffAddress.evaluate(node => {
            const css = getComputedStyle(node)
            return [css.color,css.backgroundColor]
        }), ['rgb(245, 247, 245)','rgb(23, 41, 28)'])
        const status=page.getByTestId('signed')
        assert.equal(await status.textContent(),'Incomplete')
        await page.getByLabel('Signatory name').fill('Synthetic Parent')
        assert.equal(await status.textContent(),'Ready')
        await page.getByRole('button',{name:'Draw',exact:true}).click()
        const drawing=page.locator('canvas')
        await drawing.scrollIntoViewIfNeeded()
        const box=await drawing.boundingBox()
        assert.ok(box)
        const cdp = await page.context().newCDPSession(page)
        const point = {x: Math.round(box.x + 20), y: Math.round(box.y + 20)}
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]})
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:point.x+45,y:point.y+20}]})
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
        await cdp.detach()
        await page.getByAltText('Signature preview').waitFor()
        await page.getByRole('button',{name:'Clear signature'}).click()
        assert.equal(await status.textContent(),'Incomplete')
        await page.getByRole('button',{name:'Upload',exact:true}).click()
        const input=page.getByLabel(/Signature image/)
        await input.setInputFiles({name:'fake.png',mimeType:'image/png',buffer:Buffer.from('not an image')})
        await page.getByRole('alert').getByText(/does not match/).waitFor()
        const png=await page.evaluate(()=>{
            const canvas=document.createElement('canvas')
            canvas.width=120;canvas.height=50
            const ctx=canvas.getContext('2d')
            ctx.fillStyle='#254536';ctx.fillRect(5,5,90,5)
            return canvas.toDataURL().split(',')[1]
        })
        await input.setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
        await page.getByAltText('Signature preview').waitFor()
        assert.equal(await status.textContent(),'Ready')
        if(process.env.THQ_BROWSER_EVIDENCE) await page.screenshot({path:resolve(process.env.THQ_BROWSER_EVIDENCE,'signature-and-address.png'),fullPage:true})
    } finally {
        await browser?.close()
        await server.close()
    }
})
