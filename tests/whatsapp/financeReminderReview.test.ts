import { createFinanceWhatsAppReview, verifyFinanceWhatsAppReview } from '../../supabase/functions/_shared/financeWhatsAppReview.ts'

Deno.test('finance reminder review expires and binds the exact recipient, issue, actor and sender',async()=>{
    const scope={
        organisationId:'club',actorId:'staff',chargeId:'charge',issueId:'private-request',contactId:'guardian',
        playerId:'player',teamId:'team',destination:'+447700900001',sender:'managed_shared' as const,senderBinding:'100:200',
    }
    const start=Date.parse('2027-01-01T00:00:00Z'), secret='synthetic only '.repeat(3)
    const ticket=await createFinanceWhatsAppReview(scope,secret,start)
    const verify=(current:Parameters<typeof verifyFinanceWhatsAppReview>[1],now=start,value=ticket)=>
        verifyFinanceWhatsAppReview(value,current,secret,now)
    if (!await verify(scope) || ticket.includes(scope.destination) || ticket.includes(scope.issueId)) throw new Error('Invalid review proof')
    for (const current of [
        {...scope,organisationId:'other club'},{...scope,actorId:'other staff'},{...scope,issueId:'rotated'},
        {...scope,destination:'+447701000001'},{...scope,contactId:'other guardian'},{...scope,sender:'dedicated' as const},
        {...scope,senderBinding:'100:201'},
    ]) {
        if (await verify(current)) throw new Error('A changed scope was accepted')
    }
    if (await verify(scope,start+300000) || await verify(scope,start,'invalid') || await verify(scope,start,ticket+'.extra')) {
        throw new Error('An expired or invalid review was accepted')
    }
})
