import { test } from 'node:test'
import assert from 'node:assert/strict'
import { journey } from './club-browser.mjs'

const mocks={
    organisationService:"export const getOrganisation=async id=>({id,name:'Synthetic',organisation_type:id==='club'?'club':'competition_organiser'})",
    supabaseClient:`
        const teams=['One','Two','Three','Four'].map(name=>({name,id:name}))
        const links=[]
        export const supabase={from(table){
            return {data:table==='teams'?teams:links,select(){return this},order(){return this},
                eq(field,value){if(field==='organisation_id'&&value!=='club')throw Error('wrong club');return this},
                upsert(rows,options){
                    window.calls.push({rows,options})
                    links.push(...rows)
                    this.data=rows
                    return this
                }}
        }}`,
    entry:`import {createElement as h} from 'react'
        import {createRoot} from 'react-dom/client'
        import {ClubSetupStep} from '/src/components/onboarding/ClubSetupStep'
        import {SeasonTeams} from '/src/components/admin/Seasons/SeasonTeams'
        import '/src/styles.css'
        window.calls=[]
        const seasons=['draft','active','archived'].map(status=>({name:status,status,id:status,season_label:'Synthetic'}))
        createRoot(document.querySelector('main')).render(location.search==='?teams'
            ? h(SeasonTeams,{org:'club',seasons})
            : h(ClubSetupStep,{organisationId:location.search.slice(1),onFinish:()=>window.calls.push('finish')}))`
}
test('FCFS-01 setup scopes the workspace and links four teams once',()=>journey(mocks,async(page,base)=>{
    const visit=name=>page.goto(base+'/recovery?'+name)
    await visit('foreign')
    await page.getByRole('alert').waitFor()
    assert.ok(await page.getByText('Finish now',{exact:true}).isDisabled())
    await visit('club')
    await page.getByText('What can I set up later?').click()
    await page.getByText(/verify guardians before youth invitations/).waitFor()
    await page.getByText('Finish now',{exact:true}).click()
    assert.deepEqual(await page.evaluate(()=>window.calls),['finish'])
    await visit('teams')
    const season=page.getByRole('combobox')
    await season.selectOption('draft')
    assert.equal(await season.locator('option').count(),3)
    for(const name of ['One','Two','Three','Four'])await page.getByLabel(name,{exact:true}).check()
    await page.getByText('Link selected teams (4)').click()
    await page.getByText(/New team links: 4/).waitFor()
    const [call]=await page.evaluate(()=>window.calls)
    assert.equal(call.options.ignoreDuplicates,true)
    assert.equal(call.rows.length,4)
    assert.ok(call.rows.every(t=>t.organisation_id==='club'&&t.season_id==='draft'))
    assert.equal(await page.locator('input:checked:disabled').count(),4)
}))
