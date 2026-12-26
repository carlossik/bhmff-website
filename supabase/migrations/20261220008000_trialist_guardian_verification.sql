begin;

create table public.club_trial_guardian_verifications (
    trialist_id uuid primary key references public.club_trialists(id) on delete cascade,
    organisation_id uuid not null references public.organisations(id) on delete cascade,
    team_id uuid not null,
    contact_id uuid not null references public.communication_contacts(id) on delete cascade,
    verified_email text not null,
    trial_updated_at timestamptz not null,
    verified_by uuid not null,
    verified_at timestamptz not null default now()
);

alter table public.club_trial_guardian_verifications enable row level security;
revoke all on public.club_trial_guardian_verifications from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.club_trial_guardian_verifications to service_role;

-- Serialize staff attestation against concurrent edits to the saved trial.
create function public.validate_trial_guardian() returns trigger
language plpgsql set search_path = '' as $$
begin
    perform 1 from public.club_trialists t
    join public.communication_contacts c on c.id = new.contact_id and c.organisation_id = t.organisation_id
        and c.team_id = t.team_id and c.active and c.operational_email_enabled
        and c.subject_type = 'guardian' and c.email = new.verified_email
    where t.id = new.trialist_id and t.organisation_id = new.organisation_id
        and t.team_id = new.team_id and t.updated_at = new.trial_updated_at
        and lower(trim(t.guardian_email)) = new.verified_email
    for share of t, c;
    if not found then raise exception 'Trial or guardian contact changed'; end if;
    return new;
end;
$$;
revoke all on function public.validate_trial_guardian() from public, anon, authenticated;
create trigger validate_trial_guardian before insert or update on public.club_trial_guardian_verifications
for each row execute function public.validate_trial_guardian();

-- A saved identity or destination change invalidates the previous attestation,
-- even when someone later restores the old values.
create function public.invalidate_trial_guardian() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    delete from public.club_trial_guardian_verifications where trialist_id = old.id;
    return new;
end;
$$;
revoke all on function public.invalidate_trial_guardian() from public, anon, authenticated;
create trigger invalidate_trial_guardian after update on public.club_trialists
for each row when (
    (old.organisation_id,old.team_id,old.season_id,old.first_name,old.last_name,old.date_of_birth,
     old.guardian_name,old.guardian_email,old.linked_player_id,old.linked_squad_member_id)
    is distinct from
    (new.organisation_id,new.team_id,new.season_id,new.first_name,new.last_name,new.date_of_birth,
     new.guardian_name,new.guardian_email,new.linked_player_id,new.linked_squad_member_id)
) execute function public.invalidate_trial_guardian();

commit;
