begin;
create function public.get_registration_share_preview(p_link uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('club',o.name,'crest',o.logo_url,'primaryColour',o.primary_colour,
      'secondaryColour',o.secondary_colour,'sport',to_jsonb(o)->>'sport','team',t.name,'season',s.season_label)
    from public.club_registration_links l
    join public.organisations o on o.id=l.organisation_id
    join public.teams t on t.id=l.team_id and t.organisation_id=l.organisation_id
    join public.club_seasons s on s.id=l.season_id and s.organisation_id=l.organisation_id
    where l.id=p_link and l.invite_email is null and l.corrects_submission_id is null
      and l.revoked_at is null and l.used_at is null and l.expires_at>now()
      and public.club_registration_scope_active(l.organisation_id,l.team_id,l.season_id)
$$;
revoke all on function public.get_registration_share_preview(uuid) from public,service_role;
grant execute on function public.get_registration_share_preview(uuid) to anon,authenticated;

create table public.club_registration_confirmation_outbox (
    submission_id uuid not null references public.club_registration_submissions(id),
    organisation_id uuid not null references public.organisations(id),
    channel text not null check (channel in ('email','whatsapp')),
    destination text,
    registration_member_id uuid not null references public.club_squad_members(id),
    status text not null check (status in ('queued','unavailable','sending','sent','failed','unconfirmed')),
    detail text,
    provider_message_id text,
    created_at timestamptz not null default now(),
    attempted_at timestamptz,
    primary key (submission_id,channel)
);
alter table public.club_registration_confirmation_outbox enable row level security;
revoke all on public.club_registration_confirmation_outbox from public,anon,authenticated,service_role;

create function public.resolve_registration_confirmation(p_submission uuid)
returns table(email text,whatsapp text,preference text)
language sql stable security definer set search_path='' as $$
    select case when r.email_consent and nullif(btrim(coalesce(r.applicant_email,r.verified_email)),'') is not null
                   and (p.squad_age_classification='adult' and lower(btrim(p.email))=lower(btrim(coalesce(r.applicant_email,r.verified_email)))
                        or c.id is not null and lower(btrim(c.email))=lower(btrim(coalesce(r.applicant_email,r.verified_email)))
                        and (c.operational_email_enabled or mr.resolution in ('new','separate')))
                   and not exists(select from public.communication_contacts opted
                        where opted.organisation_id=l.organisation_id and opted.active and not opted.operational_email_enabled
                          and lower(btrim(opted.email))=lower(btrim(coalesce(r.applicant_email,r.verified_email)))
                          and not (opted.id is not distinct from c.id and coalesce(mr.resolution in ('new','separate'),false)))
                then lower(btrim(coalesce(r.applicant_email,r.verified_email))) end,
           case when r.whatsapp_consent and c.operational_whatsapp_enabled
                   and coalesce(c.whatsapp_e164,c.phone_e164)=coalesce(r.alternative_whatsapp,nullif(r.guardian_mobile,''))
                then coalesce(c.whatsapp_e164,c.phone_e164) end,
           coalesce(c.squad_contact_preference,r.preferred_channel,'none')
    from public.club_registration_submissions r
    join public.club_registration_links l on l.id=r.link_id
    join public.club_squad_members sm on sm.id=r.member_id and sm.organisation_id=l.organisation_id and sm.active
      and sm.team_id=l.team_id and sm.season_id=l.season_id
    join public.club_players p on p.id=sm.player_id and p.organisation_id=l.organisation_id and p.active
    left join public.club_registration_manual_reviews mr on mr.submission_id=r.id and mr.organisation_id=l.organisation_id
    left join lateral (
        select contact.* from public.club_calendar_guardians g
        join public.communication_contacts contact on contact.id=g.contact_id and contact.organisation_id=l.organisation_id
        where g.player_id=p.id and g.revoked_at is null and contact.active and contact.subject_type='guardian'
            and (mr.guardian_contact_id is null or contact.id=mr.guardian_contact_id)
            and lower(btrim(contact.display_name))=lower(btrim(r.guardian_name))
        order by (g.primary_designated_at is not null) desc,g.contact_id
        limit 1
    ) c on p.squad_age_classification is distinct from 'adult'
    where r.id=p_submission and r.approved_at is not null and public.club_registration_pilot_enabled(l.organisation_id)
$$;
revoke all on function public.resolve_registration_confirmation(uuid) from public,anon,authenticated,service_role;

create function public.enqueue_registration_confirmation()
returns trigger language plpgsql security definer set search_path='' as $$
declare l public.club_registration_links; delivery record; selected text;
begin
    if old.member_id is not null or new.member_id is null or new.approved_at is null then return new; end if;
    select * into l from public.club_registration_links where id=new.link_id;
    if not public.club_registration_pilot_enabled(l.organisation_id) then return new; end if;
    select * into delivery from public.resolve_registration_confirmation(new.id);
    selected:=case when delivery.preference='whatsapp' and delivery.whatsapp is not null then 'whatsapp'
        when delivery.email is not null then 'email'
        when delivery.whatsapp is not null then 'whatsapp'
        when new.preferred_channel='whatsapp' then 'whatsapp' else 'email' end;
    insert into public.club_registration_confirmation_outbox(submission_id,organisation_id,registration_member_id,channel,destination,status,detail)
    values(new.id,l.organisation_id,new.member_id,selected,
        case when selected='email' then delivery.email else delivery.whatsapp end,
        case when (selected='email' and delivery.email is not null) or (selected='whatsapp' and delivery.whatsapp is not null) then 'queued' else 'unavailable' end,
        case when selected='whatsapp' and delivery.whatsapp is null then 'Confirm the recipient and WhatsApp consent.'
             when delivery.email is null then 'Confirm the recipient, guardian association and email consent.' end)
    on conflict do nothing;
    return new;
end;
$$;
revoke all on function public.enqueue_registration_confirmation() from public,anon,authenticated,service_role;
create trigger enqueue_registration_confirmation after update of member_id on public.club_registration_submissions
for each row execute function public.enqueue_registration_confirmation();

create function public.list_registration_confirmations(p_org uuid,p_submission uuid,p_member uuid default null)
returns table(channel text,status text,detail text,created_at timestamptz)
language sql stable security definer set search_path='' as $$
    select o.channel,o.status,o.detail,o.created_at from public.club_registration_confirmation_outbox o
    join public.club_squad_members m on m.id=o.registration_member_id and m.organisation_id=p_org
    where o.organisation_id=p_org and (o.submission_id=p_submission or m.id=p_member)
      and public.club_registration_pilot_enabled(p_org)
      and public.has_customer_communications_membership(p_org,true) and public.calendar_can_manage(p_org,m.team_id)
$$;
revoke all on function public.list_registration_confirmations(uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.list_registration_confirmations(uuid,uuid,uuid) to authenticated;

create function public.claim_registration_confirmation(p_submission uuid,p_channel text default 'email')
returns jsonb language plpgsql security definer set search_path='' as $$
declare job public.club_registration_confirmation_outbox; allowable record; payload jsonb;
begin
    select * into job from public.club_registration_confirmation_outbox
    where submission_id=p_submission and channel=p_channel and status='queued' for update;
    if not found then return null; end if;
    select * into allowable from public.resolve_registration_confirmation(p_submission);
    if not found or job.destination is null or (case when p_channel='email' then allowable.email else allowable.whatsapp end) is distinct from job.destination then
        update public.club_registration_confirmation_outbox set status='unavailable',detail='Recipient or permission has changed.'
        where submission_id=p_submission and channel=p_channel;
        return null;
    end if;
    select jsonb_build_object('destination',job.destination,'email',case when p_channel='email' then job.destination end,'organisation',job.organisation_id,'guardian',r.guardian_name,'participant',concat_ws(' ',p.first_name,p.last_name),
       'club',o.name,'team',t.name,'season',s.season_label,'colour',o.primary_colour,'reference',left(r.id::text,8),
       'replyTo', (select to_jsonb(settings)->>'reply_to_email' from public.communication_settings settings where settings.organisation_id=o.id))
    into payload
    from public.club_registration_submissions r join public.club_squad_members sm on sm.id=job.registration_member_id
    join public.club_players p on p.id=sm.player_id join public.organisations o on o.id=job.organisation_id
    join public.teams t on t.id=sm.team_id join public.club_seasons s on s.id=sm.season_id where r.id=p_submission;
    if payload is null then return null; end if;
    update public.club_registration_confirmation_outbox set status='sending',attempted_at=clock_timestamp()
    where submission_id=p_submission and channel=p_channel;
    return payload;
end;
$$;
revoke all on function public.claim_registration_confirmation(uuid,text) from public,anon,authenticated;
grant execute on function public.claim_registration_confirmation(uuid,text) to service_role;

create function public.finish_registration_confirmation(p_submission uuid,p_status text,p_provider_id text,p_channel text default 'email',p_detail text default null)
returns void language sql security definer set search_path='' as $$
    update public.club_registration_confirmation_outbox
    set status=p_status,provider_message_id=p_provider_id,
        detail=case when p_status='unavailable' then left(p_detail,180) when p_status='sent' then null when p_status='failed' then 'The provider rejected this message.'
            else 'Provider outcome could not be confirmed. Check delivery before retrying.' end
    where submission_id=p_submission and channel=p_channel and status='sending'
      and p_status in ('sent','failed','unconfirmed','unavailable')
$$;
revoke all on function public.finish_registration_confirmation(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.finish_registration_confirmation(uuid,text,text,text,text) to service_role;
create function public.retry_registration_confirmation(p_org uuid,p_submission uuid,p_channel text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
    if not public.club_registration_pilot_enabled(p_org)
      or not public.has_customer_communications_membership(p_org,true) then return false; end if;
    update public.club_registration_confirmation_outbox o set status='queued',detail=null
    where o.submission_id=p_submission and o.organisation_id=p_org and o.channel=p_channel
      and o.status='failed'
      and exists(select from public.club_squad_members m where m.id=o.registration_member_id
          and m.organisation_id=p_org and public.calendar_can_manage(p_org,m.team_id));
    return found;
end;
$$;
revoke all on function public.retry_registration_confirmation(uuid,uuid,text) from public,anon,service_role;
grant execute on function public.retry_registration_confirmation(uuid,uuid,text) to authenticated;
commit;
