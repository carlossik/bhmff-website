begin;

create table public.club_trial_guardian_verifications (
    trialist_id uuid primary key references public.club_trialists(id) on delete cascade,
    organisation_id uuid not null references public.organisations(id) on delete cascade,
    team_id uuid not null,
    contact_id uuid not null references public.communication_contacts(id) on delete cascade,
    verified_email text not null,
    verified_by uuid not null,
    verified_at timestamptz not null default now()
);

alter table public.club_trial_guardian_verifications enable row level security;
revoke all on public.club_trial_guardian_verifications from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.club_trial_guardian_verifications to service_role;

commit;
