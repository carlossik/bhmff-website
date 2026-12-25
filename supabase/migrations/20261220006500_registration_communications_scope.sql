begin;

create function public.registration_correction_communication_context(p_org uuid,p_link uuid,p_secret text,p_application uuid)
returns jsonb language sql stable security definer set search_path='' as $$
    select jsonb_build_object('club',o.name,'team',t.name,'season',s.season_label,
        'email',nullif(lower(btrim(case when r.guardian_user_id is not null then r.verified_email else r.applicant_email end)), ''),
        'whatsapp',case when r.whatsapp_consent then nullif(coalesce(r.alternative_whatsapp,nullif(r.guardian_mobile,'')),'') end)
    from public.club_registration_links l
    join public.club_registration_submissions r on r.id=l.corrects_submission_id
    join public.club_registration_links original on original.id=r.link_id and original.organisation_id=l.organisation_id
    join public.organisations o on o.id=l.organisation_id
    join public.teams t on t.id=l.team_id and t.organisation_id=p_org
    join public.club_seasons s on s.id=l.season_id and s.organisation_id=p_org
    where l.id=p_link and r.id=p_application and l.organisation_id=p_org
      and l.token_hash=extensions.digest(p_secret,'sha256')
      and l.expires_at>now() and l.revoked_at is null and l.used_at is null
      and r.review_state='correction_requested' and r.member_id is null
      and public.club_registration_pilot_enabled(p_org)
      and public.has_customer_communications_membership(p_org,true)
      and public.calendar_can_manage(p_org,l.team_id);
$$;
revoke all on function public.registration_correction_communication_context(uuid,uuid,text,uuid) from public,anon,service_role;
grant execute on function public.registration_correction_communication_context(uuid,uuid,text,uuid) to authenticated;

create function public.validate_registration_communication(p_org uuid,p_link uuid,p_secret text,p_channel text,p_recipient text,p_application uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare link public.club_registration_links; correction jsonb;
begin
    if auth.uid() is null or not public.club_registration_pilot_enabled(p_org)
        or not public.has_customer_communications_membership(p_org,true)
        or p_secret is null or p_secret !~ '^[0-9a-f]{64}$' then return null; end if;
    select l.* into link from public.club_registration_links l
    where l.id=p_link and l.organisation_id=p_org and l.token_hash=extensions.digest(p_secret,'sha256')
      and l.expires_at>now() and l.revoked_at is null and l.used_at is null
      and l.corrects_submission_id is not distinct from p_application and public.calendar_can_manage(p_org,l.team_id)
      and public.club_registration_scope_active(p_org,l.team_id,l.season_id);
    if found and p_application is not null then
        correction:=public.registration_correction_communication_context(p_org,p_link,p_secret,p_application);
        if correction is null or p_recipient is distinct from correction->>p_channel then return null; end if;
    end if;
    if link.id is null or p_recipient is null or p_channel is null or p_channel not in ('email','whatsapp')
        or (p_application is null and link.invite_email is not null and (p_channel<>'email' or lower(btrim(p_recipient))<>link.invite_email))
        or (p_channel='email' and (length(p_recipient)>254 or p_recipient !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'))
        or (p_channel='whatsapp' and p_recipient !~ public.international_telephone_pattern())
        or exists(select from public.communication_contacts c where c.organisation_id=p_org
            and ((p_channel='email' and lower(btrim(c.email))=lower(btrim(p_recipient)) and not c.operational_email_enabled)
              or (p_channel='whatsapp' and p_recipient in (c.phone_e164,c.whatsapp_e164) and not c.operational_whatsapp_enabled))) then
        return null;
    end if;
    return jsonb_build_object('individual',link.invite_email is not null or p_application is not null,'team',
        (select name from public.teams where id=link.team_id and organisation_id=p_org),
        'season',(select season_label from public.club_seasons where id=link.season_id and organisation_id=p_org));
end;
$$;
revoke all on function public.validate_registration_communication(uuid,uuid,text,text,text,uuid) from public,anon,service_role;
grant execute on function public.validate_registration_communication(uuid,uuid,text,text,text,uuid) to authenticated;

-- Preserve the optional emergency-contact description when the existing
-- audited staff-correction RPC rebuilds the contact's JSON.
do $migration$
declare definition text;
    marker constant text := '''relationship'',btrim(input_contact->>''relationship''),''phone'',';
begin
    definition := pg_get_functiondef('public.correct_staff_reviewed_registration(uuid,uuid,jsonb,text,text)'::regprocedure);
    if strpos(definition,marker)=0 then raise exception 'Emergency contact correction definition has changed'; end if;
    execute replace(definition,marker,$patch$
'relationship',btrim(input_contact->>'relationship'),
'relationshipDescription',case when input_contact->>'relationship'='other'
    then nullif(left(btrim(input_contact->>'relationshipDescription'),80),'') end,'phone',$patch$);
end
$migration$;

commit;
