begin;

create function public.claim_calendar_reminders_with_academy_guardians(p_limit integer default 50)
returns table(job_id uuid,token text) language plpgsql security definer set search_path=pg_catalog,public,extensions as $$
declare rec record;v_token text;v_id uuid;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Server access required.'; end if;
 for rec in
 select e.id as event_id,c.id as contact_id,ch.channel,target.squad_member_id
 from public.club_calendar_events e join public.organisations o on o.id=e.organisation_id
 join public.communication_contacts c on c.organisation_id=e.organisation_id and c.active
   and (c.team_id=e.team_id or (c.subject_type='guardian' and public.club_registration_pilot_enabled(e.organisation_id)))
 cross join lateral unnest(e.reminder_channels) ch(channel)
 cross join lateral public.calendar_guardian_targets(e.id,c.id,ch.channel) target
 where e.status='scheduled' and e.reminder_minutes is not null and e.starts_at-make_interval(mins=>e.rsvp_cutoff_minutes)>now()
 and e.starts_at-make_interval(mins=>e.reminder_minutes)<=now()
 and o.status='active' and o.subscription_status in ('active','trial','past_due') and 'Calendar'=any(o.enabled_modules)
 and (o.subscription_status<>'trial' or o.trial_end>now())
 and (o.pilot_expires_at is null or o.pilot_expires_at>now() or o.subscription_status='active')
 and ((ch.channel='email' and c.operational_email_enabled and c.email is not null)
 or(ch.channel='whatsapp' and c.operational_whatsapp_enabled and coalesce(c.whatsapp_e164,c.phone_e164) is not null))
 and not exists(select 1 from public.club_calendar_reminders r where r.event_id=e.id and r.contact_id=c.id and r.channel=ch.channel and r.squad_member_id is not distinct from target.squad_member_id)
 order by e.starts_at,c.id limit least(greatest(p_limit,1),50)
 loop
  v_token=encode(gen_random_bytes(32),'hex');v_id=null;
  insert into public.club_calendar_reminders(event_id,contact_id,channel,squad_member_id,token_hash)
  values(rec.event_id,rec.contact_id,rec.channel,rec.squad_member_id,encode(digest(v_token,'sha256'),'hex'))
  on conflict(event_id,contact_id,channel,squad_member_id) do nothing returning id into v_id;
  if v_id is not null then job_id=v_id;token=v_token;return next;end if;
 end loop;
end $$;


revoke all on function public.claim_calendar_reminders_with_academy_guardians(integer) from public,anon,authenticated,service_role;
grant execute on function public.claim_calendar_reminders_with_academy_guardians(integer) to service_role;

create function public.search_registration_publication_content(p_org uuid,p_submission uuid,p_kind text,p_search text)
returns table(id uuid,title text,status text)
language plpgsql stable security definer set search_path='' as $$
begin
    if auth.uid() is null or not public.club_registration_pilot_enabled(p_org)
       or not public.has_customer_communications_membership(p_org,true)
       or not exists(select from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
           where r.id=p_submission and r.approved_at is not null and l.organisation_id=p_org
             and public.calendar_can_manage(p_org,l.team_id))
    then return; end if;

    if p_kind='articles' then
        return query select a.id,a.title,a.status from public.articles a where a.organisation_id=p_org
           and strpos(lower(a.title),lower(left(btrim(coalesce(p_search,'')),120)))>0
           order by a.title,a.id limit 20;
    elsif p_kind='media' then
        return query select m.id,m.title,m.status from public.media m where m.organisation_id=p_org
           and strpos(lower(m.title),lower(left(btrim(coalesce(p_search,'')),120)))>0
           order by m.title,m.id limit 20;
    end if;
end;
$$;
revoke all on function public.search_registration_publication_content(uuid,uuid,text,text) from public,anon,service_role;
grant execute on function public.search_registration_publication_content(uuid,uuid,text,text) to authenticated;


create function public.list_academy_announcement_email_recipients(p_org uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select case when not public.club_registration_pilot_enabled(p_org) then null else coalesce((
        with roster as (
            select distinct p.id,p.first_name,p.last_name,p.email,p.squad_age_classification,p.squad_email_consent
            from public.club_squad_members sm
            join public.club_seasons s on s.id=sm.season_id and s.organisation_id=p_org and s.status='active'
            join public.club_players p on p.id=sm.player_id and p.organisation_id=p_org and p.active
            where sm.organisation_id=p_org and sm.active and sm.registration_status<>'inactive'
        ), eligible as (
            select c.id as contact_id,c.display_name as recipient_name,lower(btrim(c.email)) as email
            from roster p
            join public.club_calendar_guardians g on g.player_id=p.id and g.revoked_at is null and g.verified_at is not null
            join public.communication_contacts c on c.id=g.contact_id and c.organisation_id=p_org and c.subject_type='guardian'
            where p.squad_age_classification is distinct from 'adult' and c.active and c.operational_email_enabled
                and nullif(btrim(c.email),'') is not null and lower(btrim(g.email))=lower(btrim(c.email))
                and not exists(select from public.communication_contacts opt
                    where opt.organisation_id=p_org and opt.active and opt.subject_type='guardian'
                      and lower(btrim(opt.email))=lower(btrim(c.email)) and not opt.operational_email_enabled)
            union all
            select null,concat_ws(' ',p.first_name,p.last_name),lower(btrim(p.email)) from roster p
            where p.squad_age_classification='adult' and p.squad_email_consent and nullif(btrim(p.email),'') is not null
        )
        select jsonb_agg(jsonb_build_object('contactId',contact_id,'recipientName',recipient_name,'email',email) order by email)
        from (select distinct on (email) * from eligible order by email,contact_id nulls last,recipient_name) recipient
    ),'[]'::jsonb) end
$$;
revoke all on function public.list_academy_announcement_email_recipients(uuid) from public,anon,authenticated,service_role;
grant execute on function public.list_academy_announcement_email_recipients(uuid) to service_role;

commit;
