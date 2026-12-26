begin;

-- An anonymous signature is evidence, not verified identity. Preserve the
-- authenticated and historically verified routes, and also accept the existing
-- audited staff review of public reusable submissions.
create or replace function public.require_verified_signature_image_signatory()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if new.member_id is not null and old.member_id is null and new.guardian_user_id is null
        and new.public_email_verified_at is null
        and exists(select from public.club_registration_signature_images i where i.submission_id=new.id)
        and not exists (
            select from public.club_registration_manual_reviews a
            join public.club_registration_links l on l.id=new.link_id and l.organisation_id=a.organisation_id
            where a.submission_id=new.id and l.invite_email is null
              and a.reviewed_by=auth.uid() and new.approved_by=a.reviewed_by
              and new.public_authority_reviewed_by=a.reviewed_by
              and new.public_authority_reviewed_at is not null
              and public.club_registration_pilot_enabled(a.organisation_id)
              and public.calendar_can_manage(a.organisation_id,l.team_id)
        )
    then raise exception 'Complete the authorised signatory review before approving this signed application.' using errcode='22023';
    end if;
    return new;
end;
$$;

-- Public intake previously recorded the outcome but did not publish the
-- staff notification used by the gated admin Realtime subscription.
create function public.notify_public_registration_submitted()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if new.guardian_user_id is not null or new.public_intake_details is null then return new; end if;
    insert into public.admin_notifications(recipient_id,scope,organisation_id,kind,source_key,target_id)
    select m.user_id,'club',l.organisation_id,'registrations.submitted',new.id::text,new.id
    from public.club_registration_links l
    join public.organisation_memberships m on m.organisation_id=l.organisation_id and m.active and m.role='super_admin'
    join public.profiles p on p.id=m.user_id and p.active
    where l.id=new.link_id and public.club_registration_pilot_enabled(l.organisation_id)
    on conflict(recipient_id,scope,kind,source_key) do nothing;
    return new;
end;
$$;
revoke all on function public.notify_public_registration_submitted() from public,anon,authenticated,service_role;
create trigger notify_public_registration_submitted after insert on public.club_registration_submissions
for each row execute function public.notify_public_registration_submitted();

commit;
