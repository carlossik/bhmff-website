-- Run after migration 065 in the disposable synthetic Academy database.
do $test$
declare
    source public.club_registration_links;
    actor uuid;
    reusable record;
    individual record;
begin
    select l.* into strict source from public.club_registration_links l
    join public.organisations o on o.id=l.organisation_id and o.name='Synthetic Academy FC'
    where l.invite_email is null limit 1;
    update public.club_registration_pilot set organisation_id=source.organisation_id,enabled=true;
    select user_id into strict actor from public.organisation_memberships
    where organisation_id=source.organisation_id and active and role='super_admin' limit 1;
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
    select * into strict reusable from public.issue_club_registration_with_eligibility(
        source.organisation_id,source.team_id,source.season_id,source.declaration_id,now()+interval '1 hour',null,false,'youth',null,null,null);
    select * into strict individual from public.issue_club_registration_with_eligibility(
        source.organisation_id,source.team_id,source.season_id,source.declaration_id,now()+interval '1 hour','bound@example.invalid',false,'youth',null,null,null);
    if public.validate_registration_communication(source.organisation_id,reusable.link_id,reusable.secret,'email','new@example.invalid') is null
       or public.validate_registration_communication(source.organisation_id,reusable.link_id,reusable.secret,'whatsapp','+233241234567') is null
       or public.validate_registration_communication(source.organisation_id,individual.link_id,individual.secret,'email','bound@example.invalid') is null
       or public.validate_registration_communication(source.organisation_id,individual.link_id,individual.secret,'email','wrong@example.invalid') is not null
       or public.validate_registration_communication(source.organisation_id,individual.link_id,individual.secret,'whatsapp','+233241234567') is not null
       or public.validate_registration_communication(source.organisation_id,individual.link_id,reusable.secret,'email','bound@example.invalid') is not null
       or public.validate_registration_communication(gen_random_uuid(),reusable.link_id,reusable.secret,'email','new@example.invalid') is not null then
        raise exception 'Registration communications capability guard failed';
    end if;
    insert into public.communication_contacts(organisation_id,team_id,subject_type,display_name,email,operational_email_enabled)
      values(source.organisation_id,source.team_id,'guardian','Synthetic Opt-out','optout@example.invalid',false);
    if public.validate_registration_communication(source.organisation_id,reusable.link_id,reusable.secret,'email','optout@example.invalid') is not null then
        raise exception 'Email opt-out was bypassed';
    end if;
    perform public.revoke_club_registration_link(source.organisation_id,reusable.link_id);
    if public.validate_registration_communication(source.organisation_id,reusable.link_id,reusable.secret,'email','new@example.invalid') is not null then
        raise exception 'Revoked link can still be sent';
    end if;
end
$test$;
