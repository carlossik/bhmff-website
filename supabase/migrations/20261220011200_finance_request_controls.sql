begin;
-- Preserve one decision even with a stale REPEATABLE READ snapshot.
-- Each approval writes the scope row. Contending snapshots either see
-- the committed decision or fail serialization and must be refreshed.
create table public.finance_scope_revisions (
    organisation_id uuid not null references public.organisations,
    currency text not null,
    scope text not null,
    revision bigint not null default 1,
    primary key(organisation_id,currency,scope)
);
alter table public.finance_scope_revisions enable row level security;
revoke all on public.finance_scope_revisions from public,anon,authenticated,service_role;
create unique index finance_one_initial_decision on public.finance_link_events(version_id)
    where decision in ('approved','rejected');

create function public.guard_finance_approval() returns trigger
language plpgsql set search_path='' as $$
declare v public.finance_link_status%rowtype;
begin
    select * into strict v from public.finance_link_status
        where organisation_id=new.organisation_id and id=new.version_id;
    if new.actor=v.created_by or v.state<>'pending' then
        raise exception 'Independent review required';
    end if;
    insert into public.finance_scope_revisions as r(organisation_id,currency,scope)
    values(v.organisation_id,v.currency,coalesce(v.team_id::text,'*')||'/'||coalesce(v.category,'*'))
    on conflict(organisation_id,currency,scope) do update set revision=r.revision+1;
    if exists(select from public.finance_link_status x where x.organisation_id=v.organisation_id
        and x.currency=v.currency and x.team_id is not distinct from v.team_id
        and x.category is not distinct from v.category and x.state='approved')
    then raise exception 'Suspend the current link for this scope first'; end if;
    return new;
end $$;
revoke all on function public.guard_finance_approval() from public,anon,authenticated,service_role;
create trigger finance_approval_scope before insert on public.finance_link_events
for each row when (new.decision='approved') execute function public.guard_finance_approval();
commit;
