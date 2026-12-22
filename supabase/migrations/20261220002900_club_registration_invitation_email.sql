begin;

alter table public.club_registration_links
    add column email_requested_at timestamptz,
    add column email_sent_at timestamptz;

create function public.claim_club_registration_email(p_org uuid,p_link uuid,p_secret text,p_confirmed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.club_registration_links; club_name text;
begin
    if auth.uid() is null or p_confirmed is distinct from true or p_secret is null or p_secret !~ '^[a-f0-9]{64}$'
       or not public.has_customer_communications_membership(p_org,true) then
        raise exception 'Club invitation access required.' using errcode='42501';
    end if;
    select r.* into l from public.club_registration_links r
    where r.id=p_link and r.organisation_id=p_org and r.token_hash=extensions.digest(p_secret,'sha256')
      and r.invite_email is not null and r.revoked_at is null and r.used_at is null and r.expires_at>now()
      and public.calendar_can_manage(p_org,r.team_id) for update;
    if l.id is null or not public.club_registration_scope_active(p_org,l.team_id,l.season_id) then
        raise exception 'This individual invitation is unavailable.' using errcode='22023';
    end if;
    if l.email_sent_at is not null then return jsonb_build_object('alreadySent',true); end if;
    if exists(select from public.communication_contacts c where c.organisation_id=p_org
         and lower(btrim(c.email))=l.invite_email and not c.operational_email_enabled) then
        raise exception 'This address has opted out of operational email.' using errcode='22023';
    end if;
    if l.email_requested_at < now()-interval '15 minutes' then
        raise exception 'The previous send could not be confirmed. Check delivery before creating another invitation.' using errcode='22023';
    end if;
    select o.name into club_name from public.organisations o where o.id=p_org;
    update public.club_registration_links set email_requested_at=coalesce(email_requested_at,clock_timestamp()) where id=l.id;
    return jsonb_build_object('email',l.invite_email,'club',club_name);
end;
$$;
revoke all on function public.claim_club_registration_email(uuid,uuid,text,boolean) from public,anon,service_role;
grant execute on function public.claim_club_registration_email(uuid,uuid,text,boolean) to authenticated;

create function public.record_club_registration_email_sent(p_org uuid,p_link uuid)
returns void language sql security definer set search_path='' as $$
    update public.club_registration_links
    set email_sent_at=coalesce(email_sent_at,clock_timestamp())
    where id=p_link and organisation_id=p_org and email_requested_at is not null
$$;
revoke all on function public.record_club_registration_email_sent(uuid,uuid) from public,anon,authenticated;
grant execute on function public.record_club_registration_email_sent(uuid,uuid) to service_role;
commit;