-- Historical registry dependency of 060, reconstructed for disposable CI only.
create table public.sports (
    id uuid primary key default gen_random_uuid(),
    name text not null check (length(trim(name)) > 0),
    slug text not null unique check (length(trim(slug)) > 0),
    icon_key text,
    active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
alter table public.sports enable row level security;
grant select on public.sports to authenticated;
create policy "Authenticated users can view sports" on public.sports for select to authenticated using (true);

alter table public.competitions add column if not exists sport_id uuid;
alter table public.competitions add constraint competitions_sport_id_fkey
    foreign key (sport_id) references public.sports(id) on delete restrict;
