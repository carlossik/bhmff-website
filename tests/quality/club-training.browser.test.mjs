import assert from 'node:assert/strict'
import { test } from 'node:test'
import { journey } from './club-browser.mjs'
const mocks={
    OrganisationContext:`import { useSyncExternalStore } from 'react'
        const listen = callback => {
            window.addEventListener('test-workspace',callback)
            return () => window.removeEventListener('test-workspace',callback)
        }
        export const useOrganisation=()=>({currentOrganisation:{id:useSyncExternalStore(listen,()=>window.testOrg ?? 'club')},
            profile:{id:'admin'},currentRole:'super_admin'})`,
    CalendarContacts:'export const CalendarContacts=()=>null',
    RegistrationAccessSettings:'export const RegistrationAccessSettings=()=>null',
    DelegatedAssignmentsManager:'export const DelegatedAssignmentsManager=()=>null',
    DelegatedRoleTitleSettings:'export const DelegatedRoleTitleSettings=()=>null',
    userService:"export const userService={inviteUser:async values=>window.calls.push(['invite',values]),toggleClubMembership:async(user,org)=>{window.suspended=user.active;window.calls.push(['toggle',org])},getUsers:async()=>[{user_id:'coach',organisation_id:'club',profile_active:true,role:'match_official',full_name:'Test coach',membership_id:'mem',email:'test@example.invalid',active:!window.suspended}]}",
    supabaseClient:`
    const rows={
        coaches:[],teams:[{id:'team',name:'U14'}],
        club_seasons:[{id:'season',status:'active',name:'Season'}],
        club_calendar_events:[{id:'event',title:'Skills',team_id:'team',organisation_id:'club',season_id:'season',event_type:'training',
            starts_at:new Date(Date.now()+10800000).toISOString(),ends_at:new Date(Date.now()+14400000).toISOString(),timezone:'Europe/London',status:'scheduled',rsvp_cutoff_minutes:120,reminder_channels:[]}],
        club_squad_members:[{id:'member',club_players:{first_name:'Test',last_name:'Member'}}]
    }
    export const supabase={
        from(name){
            return {data:rows[name]??[],select(){return this},eq(){return this},gte(){return this},lt(){return this},neq(){return this},is(){return this},order(){return name==='coaches'?Promise.resolve(this):this},
                insert(row){this.data={...row,id:'record',updated_at:'v1',active:true};rows.coaches=[this.data];return this},
                update(row){this.data={...rows.coaches[0],...row};rows.coaches=[this.data];return this},
                single(){return Promise.resolve(this)},delete(){return this},
                upsert(row){window.calls.push([name,row]);return this}}
        },
        async rpc(name,args){
            window.calls.push([name,args])
            const result={
                get_calendar_responses:window.newReply?[{contactName:'Synthetic guardian',contactId:'demo',
                    playerName:'Fresh reply',playerId:'member',response:'yes',status:'dry_run',channel:'email'}]:[],
                preview_calendar_roster_email:[
                    {id:'member',name:'Verified participant',status:'eligible',emailRecipients:1,recipientType:'guardian'},
                    {id:'other',name:'Unverified participant',status:'no_eligible_email',emailRecipients:0}],
                queue_calendar_roster_email:1,
                calendar_rsvp:{organisation:'Synthetic club',title:'Session',timezone:'Europe/London',
                    playerName:args.p_token==='guardian'?'Synthetic child':null,response:args.p_response,
                    startsAt:new Date(Date.now()+10800000).toISOString(),endsAt:new Date(Date.now()+14400000).toISOString(),
                    responseDeadline:new Date(Date.now()+3600000).toISOString()},
                create_calendar_series_with_rsvp_deadline:3,
                calendar_event_participants:[{id:'member',name:'Test Member',selected:true}],
                get_calendar_rsvp_history:[{id:'h',response:'yes',previousResponse:'maybe',recordedAt:new Date().toISOString(),playerName:'Test Member'}],
                override_calendar_participant_rsvp:true,
                training_attendance_report_range:{
                    summary:[{member_id:'member',player_name:args.p_org==='other'?'Other Member':'Test Member',
                        present:2,late:1,absent:1,excused:1}],
                    sessions:[{...rows.club_calendar_events[0], organisation_id:args.p_org,
                        title:'Previous training',starts_at:'2026-11-15T12:00:00Z'}]
                }
            }
            return {data:result[name]??[]}
        }
    }`,
    entry:`import { createRoot } from 'react-dom/client'
        import { createElement as h } from 'react'
        import { CalendarResponsePage } from '/src/pages/public/CalendarResponsePage'
        import { UserManagement } from '/src/components/admin/Users/UserManagement'
        import { ClubCalendarManager } from '/src/components/admin/Calendar/ClubCalendarManager'
        import '/src/styles.css'
        window.calls=[]
        createRoot(document.querySelector('main')).render(location.search==='?users'
            ?h(UserManagement,{currentProfile:{id:'admin',currentOrganisation:{id:'club',name:'Synthetic',organisation_type:'club'},currentMembership:{role:'super_admin'}}})
            :h(location.hash?CalendarResponsePage:ClubCalendarManager))`
}

test('THQ-79 shows one training attendance report after Calendar re-renders', async () => {
    await journey(mocks, async (page, base) => {
        const keyWarnings = []
        page.on('console', message => {
            if (message.text().includes('two children with the same key')) keyWarnings.push(message.text())
        })
        await page.clock.install({time: new Date('2026-12-15T12:00:00Z')})
        await page.goto(base + '/recovery?calendar')
        const session = page.getByRole('button', {name: /Skills.*U14/}).last()
        await session.waitFor()
        const report = page.locator('details').filter({
            has: page.locator('summary').getByText('Training attendance report', {exact: true}),
        })
        const month = page.getByLabel('Month', {exact: true})
        for (const value of ['2027-01', '2027-02', '2026-12']) {
            await month.fill(value)
        }
        assert.equal(await report.count(), 1)
        assert.deepEqual(keyWarnings, [])
        await report.getByText('Training attendance report', {exact: true}).click()
        await report.getByLabel('Report team').selectOption('team')
        await report.getByLabel('Report season').selectOption('season')
        await report.getByLabel('From',{exact:true}).fill('2026-11-15')
        await report.getByLabel('To',{exact:true}).fill('2026-11-14')
        await report.getByRole('button', {name: 'Show attendance'}).click()
        await report.getByRole('alert').getByText('The start date must be on or before the end date.').waitFor()
        await report.getByLabel('To',{exact:true}).fill('2026-11-15')
        await report.getByRole('button', {name: 'Show attendance'}).click()
        await report.getByText('Test Member · 75%').waitFor()
        await report.getByText('Present 2 · Late 1 · Absent 1 · Excused 1').waitFor()
        await report.getByRole('button',{name:/Previous training.*U14/}).click()
        await page.getByLabel('Attendance for Test Member').waitFor()
        await page.getByRole('button', {name: '← Club calendar'}).click()
        assert.equal(await report.count(), 1)
        await report.getByText('Test Member · 75%').waitFor()
        assert.equal(await report.getByLabel('From',{exact:true}).inputValue(),'2026-11-15')
        assert.deepEqual(await page.evaluate(() => window.calls.filter(([name]) => name === 'training_attendance_report_range')), [
            ['training_attendance_report_range', {p_org:'club', p_team:'team', p_season:'season',p_from:'2026-11-15',p_to:'2026-11-15'}],
        ])
        await page.evaluate(()=>{window.testOrg='other';window.dispatchEvent(new Event('test-workspace'))})
        await page.getByText('Test Member · 75%').waitFor({state:'detached'})
        assert.equal(await report.count(),1)
        await report.getByText('Training attendance report',{exact:true}).click()
        assert.equal(await report.getByLabel('From',{exact:true}).inputValue(),'')
        await report.getByLabel('Report team').selectOption('team')
        await report.getByLabel('Report season').selectOption('season')
        await report.getByRole('button',{name:'Show attendance'}).click()
        await report.getByText('Other Member · 75%').waitFor()
        assert.equal(await page.getByText('Test Member · 75%').count(),0)
    })
})

test('FCFS-01 staff, FCFS-03 and FCFS-04 desktop and mobile scheduling, RSVP history and attendance',async()=>{
    await journey(mocks,async(page,base)=>{
            await page.clock.install()
            await page.goto(base+'/recovery?users')
            const accessButton=name=>page.getByRole('button',{name,exact:true})
            await accessButton('Invite team staff or referee').click()
            assert.equal(await page.getByLabel('Role *').inputValue(),'match_official')
            await page.getByLabel('Full Name *').fill('Test Referee')
            await page.getByLabel('Email *').fill('referee@example.invalid')
            await accessButton('Send Invitation').click()
            await page.waitForFunction(()=>window.calls.some(c=>c[0]==='invite'))
            const invitation=await page.evaluate(()=>window.calls[0][1])
            assert.equal(invitation.organisationId,'club')
            assert.equal(invitation.role,'match_official')
            await accessButton('Deactivate').click()
            page.once('dialog',dialog=>dialog.accept())
            await accessButton('Activate').click()
            await accessButton('Deactivate').waitFor()
            assert.deepEqual(await page.evaluate(()=>window.calls.slice(1)),[['toggle','club'],['toggle','club']])
            await page.goto(base+'/recovery?calendar')
            const button=name=>page.getByRole('button',{name})
            await page.getByText('Coaches, managers and club officials',{exact:true}).click()
            await button('Add staff member').click()
            await page.getByLabel('First name').fill('Demo')
            await page.getByLabel('Last name').fill('Official')
            await page.getByLabel('Staff role').selectOption('Referee')
            await button('Save staff member').click()
            await page.getByText(/Demo Official.*Referee.*Club-wide/).waitFor()
            await button('Edit staff member').click()
            await page.getByLabel('Staff role').selectOption('Team manager')
            await page.getByLabel('Staff team').selectOption('team')
            await button('Save staff member').click()
            await page.getByText(/Demo Official.*Team manager.*U14/).waitFor()
            await button(/^Archive$/).click()
            await button('Show archived').click()
            await button('Restore').click()
            await button('Show active').click()
            await page.getByText(/Demo Official.*Team manager.*U14/).waitFor()
            const title=page.getByText('Team calendar access',{exact:true})
            await title.click()
            const access=page.locator('details').filter({has:title})
            await access.getByRole('combobox',{name:'Team',exact:true}).selectOption('team')
            await access.getByLabel('Calendar duty').selectOption('manager')
            await access.getByLabel('Staff account').selectOption('coach')
            await button('Save team access').click()
            const assignment=access.locator("span").filter({hasText:/U14.*manager.*Test coach/})
            await assignment.waitFor()
            await button('Remove access').click()
            await assignment.waitFor({state:'detached'})
            await page.getByText('Training attendance report',{exact:true}).click()
            await page.getByLabel('Report team').selectOption('team')
            await page.getByLabel('Report season').selectOption('season')
            await button('Show attendance').click()
            await page.getByText('Test Member · 75%').waitFor()
            await button(/New session/).first().click()
            await page.getByLabel('Title',{exact:true}).fill('Test session')
            await page.getByRole('combobox',{name:'Repeat',exact:true}).selectOption('weekly')
            await page.getByLabel('Repeat until').fill(new Date(Date.now()+14*86400000).toISOString().slice(0,10))
            await page.getByRole('combobox',{name:'RSVP closes before start'}).selectOption('120')
            await button(/^Save$/).click()
            await page.getByText(/3 sessions created/).waitFor()
            const args=await page.evaluate(()=>window.calls.find(c=>c[0]==='create_calendar_series_with_rsvp_deadline')[1])
            assert.equal(args.p_repeat,'weekly')
            assert.equal(args.p_rsvp_cutoff_minutes,120)
            await button(/Skills/).last().click()
            await button('Review email invitations').click()
            assert.equal(await page.getByLabel('Unverified participant',{exact:true}).isDisabled(),true)
            assert.equal(await button('Queue email invitations').isDisabled(),true)
            await page.getByLabel(/I confirm email invitations/).check()
            await button('Queue email invitations').click()
            await page.getByText(/1 email invitation queued/).last().waitFor()
            assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c[0]==='queue_calendar_roster_email')[1]),
                {p_event:'event',p_participants:['member'],p_confirmed:true})
            await page.evaluate(()=>{window.newReply=true})
            await page.clock.fastForward(31000)
            await page.getByRole('cell',{name:'Fresh reply'}).waitFor()
            await button('View RSVP history').click()
            await page.getByText(/maybe → yes/).waitFor()
            await page.getByText('Correct a participant’s RSVP').click()
            await page.getByRole('combobox',{name:'Participant',exact:true}).selectOption('member')
            await page.getByLabel('Corrected availability').selectOption('no')
            await page.getByLabel('Reason for correction').fill('Verified by staff')
            await button('Save RSVP correction').click()
            await page.getByText('Correction recorded.').waitFor()
            await button(/^Attendance \(/).click()
            await page.getByLabel('Attendance for Test Member').selectOption('late')
            assert.ok(await page.evaluate(()=>window.calls.some(([name,row])=>name==='club_calendar_attendance' && row.attendance==='late')))
            await page.goto(base+'/recovery?guardian#token=guardian')
            await page.getByText('Can Synthetic child attend?').waitFor()
            await page.getByText(/RSVP deadline:/).waitFor()
            await button('Accept').click()
            await button('Confirm RSVP').click()
            await page.getByText(/RSVP saved.*Accepted/).waitFor()
            assert.equal(await button('Confirm RSVP').count(),0)
            await page.goto(base+'/recovery?player#token=player')
            await page.getByText('Can you attend?').waitFor()
            await button('Maybe').click()
            await page.clock.fastForward(3601000)
            await page.getByText('RSVP closed',{exact:true}).waitFor()
            assert.equal(await button('Confirm RSVP').count(),0)
            assert.equal(await page.evaluate(()=>window.calls.filter(c=>c[0]==='calendar_rsvp').length),1)
    })
})
