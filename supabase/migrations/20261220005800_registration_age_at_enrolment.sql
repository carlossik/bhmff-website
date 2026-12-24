begin;

-- Unknown age may be submitted for staff review, but cannot be enrolled as an adult.
create function public.require_registration_age_before_enrolment()
returns trigger language plpgsql security definer set search_path='' as $$
begin
    if new.member_id is not null and old.member_id is null
       and exists (
           select from public.club_registration_links l
           where l.id=new.link_id and l.registration_mode='adult'
       )
       and (new.date_of_birth is null or new.date_of_birth>(current_date-interval '18 years')::date) then
        raise exception 'Confirm and record the player''s date of birth before approving an adult application. For a player under 18, use a guardian registration link.' using errcode='22023';
    end if;
    return new;
end;
$$;
revoke all on function public.require_registration_age_before_enrolment() from public,anon,authenticated,service_role;
create trigger require_registration_age_before_enrolment
before update of member_id on public.club_registration_submissions
for each row execute function public.require_registration_age_before_enrolment();

commit;
