import assert from 'node:assert/strict'
import { journey } from './club-browser.mjs'

// The one-shot Auth fixture supplies the league and its assigned official.
// Only synthetic sign-ins and the local anonymous client reach the browser.
export async function basketballJourney({url,anon,password,cid,manager,official}){
    const entry=`import {createRoot} from 'react-dom/client'
        import {createElement as h} from 'react'
        import {Contest} from '/src/multisport/App'
        import {supabase} from '/src/lib/supabaseClient'
        import '/src/styles.css'
        window.start=async ({cid,email,password,tab})=>{
            if(email){
                const {error}=await supabase.auth.signInWithPassword({email,password})
                if(error)throw Error('Local sign in failed')
            }
            createRoot(document.querySelector('main')).render(h(Contest,{id:cid,tab}))
        }`
    await journey({entry},async(page,base)=>{
        const open=async(i,tab)=>{
            await page.goto(base+'/recovery?basketball')
            await page.evaluate(()=>localStorage.clear())
            await page.reload()
            await page.waitForFunction(()=>typeof window.start==='function')
            await page.evaluate(input=>window.start(input),{cid,tab,...(i?{email:'sports'+i+'@example.test',password}:{})})
        }
        const button=name=>page.getByRole('button',{name,exact:true})
        await open(2,'Dashboard')
        await page.getByText(/Access denied/).waitFor()
        const {data,error}=await official.rpc('contest_workspace',{cid,op:'read'})
        if(error)throw Error(error.message)
        const target=data.games.find(g=>!g.score && g.editable)
        assert.ok(target)
        await open(3,'Results')
        await button('Confirm result').waitFor()
        assert.equal(await button('Publish competition & results').count(),0)
        await page.locator('.pilot select').first().selectOption(target.id)
        const fields=page.getByRole('spinbutton')
        assert.equal(await fields.count(),8)
        for(const [index,n] of [2,1,3,2,1,0,4,3].entries())await fields.nth(index).fill(String(n))
        await button('Confirm result').click()
        await page.getByText(/Result confirmed/).waitFor()
        const saved=await manager.rpc('contest_workspace',{cid,op:'read'})
        assert.deepEqual(saved.data.games.find(g=>g.id===target.id).score.parts,[[2,1],[3,2],[1,0],[4,3]])
        await open(1,'Dashboard')
        await button('Standings').click()
        await page.getByRole('table').first().waitFor()
        page.once('dialog',dialog=>dialog.accept())
        await button('Publish competition & results').click()
        await page.getByText(/Saved .*publish/).waitFor()
        await open(0,'Public')
        await page.getByRole('heading',{name:'Riverside Cup',exact:true}).waitFor()
        await page.getByRole('table').first().waitFor()
        assert.equal(await button('Confirm result').count(),0)
        assert.equal(await page.getByText(/Private Member/).count(),0)
        console.log('Local basketball browser passed',page.viewportSize().width)
    },{url,anon})
}
