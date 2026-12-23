import PostalMime from 'npm:postal-mime@2.7.2'
import { extractInboundEmail, supportMailbox } from '../../supabase/functions/platform-resend-inbound/handler.ts'

export async function prepareSupportRecovery(raw: Uint8Array) {
    if (!raw.length || raw.length > 10 * 1024 * 1024) throw new Error('Use an original message of at most 10 MiB.')
    const mail = await PostalMime.parse(raw)
    if (mail.text && mail.text.length > 100000) throw new Error('The original text exceeds the inbox storage limit. Keep the .eml intact for a separate import.')
    const sender = mail.from?.address
    if (!sender || /[\r\n]/.test(sender)) throw new Error('The original message has no valid sender.')
    const recipients = mail.to?.flatMap(item => 'address' in item && item.address ? [item.address] : []) ?? []
    const copies = mail.cc?.flatMap(item => 'address' in item && item.address ? [item.address] : []) ?? []
    const row = extractInboundEmail({
        from: sender, to: [...recipients, ...copies], subject: mail.subject, text: mail.text,
        message_id: mail.messageId, created_at: mail.date,
        headers: { references: mail.references, 'in-reply-to': mail.inReplyTo },
        reply_to: mail.replyTo?.flatMap(item => 'address' in item && item.address ? [item.address] : []) ?? [],
    }, supportMailbox)
    if (!row?.message_id) throw new Error('The original must address the support mailbox and contain an RFC Message-ID.')
    return { ...row, recipients, cc: copies, skipped_attachments: mail.attachments.length }
}

export function supportRecoverySql(row: Awaited<ReturnType<typeof prepareSupportRecovery>>, legacySchema = false): string {
    const delimiter = '$mail_' + crypto.randomUUID().replaceAll('-', '') + '$'
    const copyColumn = legacySchema ? '' : ',cc'
    const copyValue = legacySchema ? '' : ",array(select jsonb_array_elements_text(mail->'cc'))"
    const provenanceColumns = legacySchema ? '' : ',support_mailbox,recovered_from_gmail'
    const provenanceValues = legacySchema ? '' : ',true,true'
    const uniqueGuard = legacySchema ? '' : 'on conflict (message_id) where support_mailbox and message_id is not null do nothing'
    return `begin;
select pg_advisory_xact_lock(hashtextextended('platform-support-recovery',0));
with original as (select ${delimiter}${JSON.stringify(row)}${delimiter}::jsonb as mail),
created as (
    insert into public.platform_inbound_email
        (provider_id,message_id,reference_ids,reply_to,sender,recipients${copyColumn},subject,body_text,received_at,skipped_attachments${provenanceColumns})
    select gen_random_uuid(),mail->>'message_id',array(select jsonb_array_elements_text(mail->'reference_ids')),
        array(select jsonb_array_elements_text(mail->'reply_to')),mail->>'sender',
        array(select jsonb_array_elements_text(mail->'recipients'))${copyValue},
        mail->>'subject',mail->>'body_text',(mail->>'received_at')::timestamptz,(mail->>'skipped_attachments')::integer${provenanceValues}
    from original
    where not exists(select from public.platform_inbound_email existing where existing.message_id=mail->>'message_id')
    ${uniqueGuard}
    returning provider_id
)
select count(*) as inserted from created;
commit;
`
}

if (import.meta.main) {
    const [source, destination, mode] = Deno.args
    if (!source || !destination || source === destination) throw new Error('Supply the original .eml path and a new private SQL output path.')
    const recovery = await prepareSupportRecovery(await Deno.readFile(source))
    await Deno.writeTextFile(destination, supportRecoverySql(recovery, mode === '--legacy-schema'), { createNew: true, mode: 0o600 })
    console.log('Original message validated and private recovery SQL prepared. Attachment count: ' + recovery.skipped_attachments)
}
