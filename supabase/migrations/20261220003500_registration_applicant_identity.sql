begin;

create function public.submit_club_registration_with_identity(
    p_applicant_email text,p_secret text,p_request uuid,p_declaration uuid,p_first text,p_last text,p_dob date,
    p_guardian text,p_mobile text,p_relationship text,p_signature text,p_authority boolean,
    p_email_consent boolean,p_whatsapp_consent boolean,p_publicity boolean,
    p_preferred_channel text default 'none',p_alternative_whatsapp text default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare applicant_email text := lower(btrim(p_applicant_email));
begin
    if auth.uid() is null or applicant_email is null or length(applicant_email)>254
       or applicant_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
       or not exists (
           select from auth.users u
           where u.id=auth.uid() and u.email_confirmed_at is not null
             and lower(btrim(u.email))=applicant_email
       )
    then
        raise exception 'Enter the email address for your verified account, or switch to the applicant account.'
            using errcode='42501';
    end if;

    return public.submit_club_registration(p_secret,p_request,p_declaration,p_first,p_last,p_dob,
        p_guardian,p_mobile,p_relationship,p_signature,p_authority,p_email_consent,p_whatsapp_consent,
        p_publicity,p_preferred_channel,p_alternative_whatsapp);
end;
$$;
revoke all on function public.submit_club_registration_with_identity(text,text,uuid,uuid,text,text,date,text,text,text,text,boolean,boolean,boolean,boolean,text,text)
from public,anon,service_role;
grant execute on function public.submit_club_registration_with_identity(text,text,uuid,uuid,text,text,date,text,text,text,text,boolean,boolean,boolean,boolean,text,text)
to authenticated;

create or replace function public.list_club_registration_workspace(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
    if not public.club_registration_pilot_enabled(p_org) then
        raise exception 'Registration is unavailable for this club.' using errcode='42501';
    end if;
    if auth.uid() is null or not public.has_customer_communications_membership(p_org,true) then
        raise exception 'Club administrator access required.' using errcode='42501';
    end if;
    return jsonb_build_object(
        'scopes',coalesce((select jsonb_agg(jsonb_build_object('teamId',t.id,'seasonId',s.id,'label',t.name||' · '||s.season_label) order by t.name,s.season_label)
            from public.club_team_seasons ts join public.teams t on t.id=ts.team_id
            join public.club_seasons s on s.id=ts.season_id
            where ts.organisation_id=p_org and public.club_registration_scope_active(p_org,t.id,s.id)
              and public.calendar_can_manage(p_org,t.id)),'[]'::jsonb),
        'declarations',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'version',d.version) order by d.version)
            from public.club_registration_declarations d where d.organisation_id=p_org),'[]'::jsonb),
        'links',coalesce((select jsonb_agg(to_jsonb(l)) from (
            select l.id,t.name as team,s.season_label as season,l.expires_at,l.revoked_at,l.used_at,l.invite_email is not null as individual
            from public.club_registration_links l join public.teams t on t.id=l.team_id join public.club_seasons s on s.id=l.season_id
            where l.organisation_id=p_org and public.calendar_can_manage(p_org,l.team_id)
            order by l.created_at desc limit 100) l),'[]'::jsonb),
        'submissions',coalesce((select jsonb_agg(to_jsonb(r)) from (
            select r.id,r.player_first_name,r.player_last_name,t.name as team,r.submitted_at,r.approved_at,r.review_state,r.review_reason,r.date_of_birth,
                r.guardian_name,r.verified_email,r.photo_path,r.guardian_mobile,r.preferred_channel,r.alternative_whatsapp,r.relationship_type,r.signature_name,d.version,
                r.email_consent,r.whatsapp_consent,r.publicity_permission,
                (select jsonb_agg(jsonb_build_object('id',c.id,'name',c.display_name) order by c.display_name)
                    from public.communication_contacts c where c.organisation_id=p_org and c.team_id=l.team_id
                        and c.subject_type='guardian' and c.active and lower(btrim(c.email))=r.verified_email
                        and c.phone_e164=r.guardian_mobile
                        and coalesce(c.whatsapp_e164,c.phone_e164)=coalesce(r.alternative_whatsapp,r.guardian_mobile)
                        and coalesce(c.squad_contact_preference,'none')=r.preferred_channel) as guardian_matches,
                exists(select from public.communication_contacts conflict
                    where conflict.organisation_id=p_org and conflict.subject_type='guardian'
                      and (lower(btrim(conflict.email))=r.verified_email
                           or r.guardian_mobile in (conflict.phone_e164,conflict.whatsapp_e164)
                           or r.alternative_whatsapp in (conflict.phone_e164,conflict.whatsapp_e164))) as guardian_conflict
            from public.club_registration_submissions r join public.club_registration_links l on l.id=r.link_id
            join public.teams t on t.id=l.team_id join public.club_registration_declarations d on d.id=l.declaration_id
            where l.organisation_id=p_org and public.calendar_can_manage(p_org,l.team_id)
            order by r.submitted_at desc limit 100) r),'[]'::jsonb)
    );
end;
$$;

commit;
