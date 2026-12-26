import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import tailwindcss from '@tailwindcss/vite'

export async function journey(mocks,run){
    const server=await createServer({configFile:false,esbuild:{jsx:'automatic'},logLevel:'error',server:{host:'127.0.0.1',port:0},
        plugins:[tailwindcss(),{name:'recovery-fixture',enforce:'pre',
            resolveId(source){
                const key=source.split('/').pop()
                if(Object.hasOwn(mocks,key))return '\0mock-'+key
            },
            load(id){if(id.startsWith('\0mock-'))return mocks[id.slice(6)]},
            configureServer(vite){vite.middlewares.use((req,res,next)=>{
                if(!req.url.startsWith('/recovery?'))return next()
                res.setHeader('content-type','text/html')
                res.end('<main id="admin"></main><script type="module" src="/entry"></script>')
            })}
        }]})
    let browser
    try{
        await server.listen()
        const base='http://127.0.0.1:'+server.httpServer.address().port
        browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROME})
        for(const width of [390,1366]){
            const page=await browser.newPage({viewport:{width,height:844}})
            page.setDefaultTimeout(10000)
            const errors=[]
            page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
            await page.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort())
            await run(page,base)
            assert.deepEqual(errors,[])
            await page.close()
        }
    } finally {await browser?.close();await server.close()}
}
