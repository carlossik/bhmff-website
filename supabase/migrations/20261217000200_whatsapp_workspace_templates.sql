begin;

-- Customer template records contain message copy and are only accessed through the
-- existing authenticated, workspace-scoped communications function.
create table public.whatsapp_workspace_templates (
    id uuid primary key default gen_random_uuid(),
    organisation_id uuid not null references public.organisations(id) on delete cascade,
    waba_id text not null check (waba_id ~ '^[0-9]{1,32}$'),
    name text not null check (name ~ '^[a-z][a-z0-9_]{0,79}$'),
    locale text not null check (locale in ('en','en_GB','en_US')),
    draft jsonb not null check (jsonb_typeof(draft) = 'object'),
    revision integer not null default 1 check (revision > 0),
    local_state text not null default 'draft' check (local_state in ('draft','submitting','unconfirmed','submitted')),
    provider_id text check (provider_id ~ '^[0-9]{1,32}$'),
    provider_state text check (provider_state ~ '^[A-Z_]{1,48}$'),
    provider_category text check (provider_category ~ '^[A-Z_]{1,48}$'),
    quality text check (quality ~ '^[A-Z_]{1,48}$'),
    reason text check (reason ~ '^[A-Z_0-9]{1,64}$'),
    needs_sync boolean not null default false,
    synced_at timestamptz,
    observed_at timestamptz,
    approved_by uuid,
    approved_at timestamptz,
    updated_at timestamptz not null default now(),
    unique (organisation_id, waba_id, name, locale)
);
create unique index whatsapp_workspace_template_provider
    on public.whatsapp_workspace_templates(waba_id, provider_id) where provider_id is not null;

create table public.whatsapp_template_review_events (
    id bigint generated always as identity primary key,
    template_id uuid not null references public.whatsapp_workspace_templates(id) on delete cascade,
    revision integer not null,
    source text not null check (source in ('submission','reconciliation','webhook')),
    state text not null check (state ~ '^[A-Z_0-9]{1,48}$'),
    reason text check (reason ~ '^[A-Z_0-9]{1,64}$'),
    actor_id uuid,
    content_hash text check (content_hash ~ '^[a-f0-9]{64}$'),
    event_key text check (event_key ~ '^[a-f0-9]{64}$'),
    at timestamptz not null default now(),
    unique (template_id, event_key)
);
create index whatsapp_template_review_history on public.whatsapp_template_review_events(template_id, at desc, id desc);
create unique index whatsapp_template_revision_submission
    on public.whatsapp_template_review_events(template_id, revision) where source = 'submission';

alter table public.whatsapp_workspace_templates enable row level security;
alter table public.whatsapp_workspace_templates force row level security;
alter table public.whatsapp_template_review_events enable row level security;
alter table public.whatsapp_template_review_events force row level security;
revoke all on public.whatsapp_workspace_templates, public.whatsapp_template_review_events from public, anon, authenticated;
grant select, insert, update on public.whatsapp_workspace_templates to service_role;
grant select, insert on public.whatsapp_template_review_events to service_role;

-- An event invalidates cached information. Only a WABA-scoped Graph read can
-- confirm an approval. Redelivery and older observations cannot change it.
create function public.observe_whatsapp_template_review(
    p_waba text, p_template text, p_key text, p_state text, p_reason text, p_at timestamptz
) returns boolean language plpgsql set search_path = '' as $$
declare
    item public.whatsapp_workspace_templates;
begin
    select * into item from public.whatsapp_workspace_templates
    where waba_id = p_waba and provider_id = p_template and local_state = 'submitted'
    for update;
    if not found then return false; end if;

    insert into public.whatsapp_template_review_events(template_id, revision, source, state, reason, event_key, at)
    values (item.id, item.revision, 'webhook', p_state, p_reason, p_key, p_at)
    on conflict (template_id, event_key) do nothing;

    if found and (item.observed_at is null or item.observed_at <= p_at)
        and (item.synced_at is null or item.synced_at <= p_at + interval '1 second') then
        update public.whatsapp_workspace_templates
        set needs_sync = true, observed_at = p_at
        where id = item.id;
    end if;
    return true;
end;
$$;
revoke all on function public.observe_whatsapp_template_review(text,text,text,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.observe_whatsapp_template_review(text,text,text,text,text,timestamptz) to service_role;

-- Claim and record an approved revision in one transaction before any provider write.
create function public.claim_whatsapp_template_submission(
    p_org uuid, p_waba text, p_id uuid, p_revision integer, p_actor uuid
) returns setof public.whatsapp_workspace_templates language plpgsql set search_path = '' as $$
declare
    item public.whatsapp_workspace_templates;
begin
    update public.whatsapp_workspace_templates
    set local_state = 'submitting', approved_by = p_actor, approved_at = now(), updated_at = now()
    where organisation_id = p_org and waba_id = p_waba and id = p_id and revision = p_revision and local_state = 'draft'
        and exists (select 1 from public.organisation_whatsapp_connections c
            where c.organisation_id = p_org and c.waba_id = p_waba)
        and not exists (select 1 from public.organisation_whatsapp_connections c
            where c.organisation_id <> p_org and c.waba_id = p_waba)
    returning * into item;
    if not found then return; end if;

    insert into public.whatsapp_template_review_events(template_id, revision, source, state, actor_id, content_hash)
    values (item.id, item.revision, 'submission', 'SUBMITTING', p_actor,
        encode(sha256(convert_to(item.draft::text, 'UTF8')), 'hex'));
    return next item;
end;
$$;
revoke all on function public.claim_whatsapp_template_submission(uuid,text,uuid,integer,uuid) from public, anon, authenticated;
grant execute on function public.claim_whatsapp_template_submission(uuid,text,uuid,integer,uuid) to service_role;

-- Existing bindings are left intact. A newly attached WABA cannot acquire a
-- second workspace or silently inherit the first workspace's template history.
alter table public.organisation_whatsapp_connections
    add column requires_customer_activation boolean not null default false,
    add column customer_activated_at timestamptz,
    add column customer_activated_by uuid;

create function public.guard_customer_whatsapp_waba_binding() returns trigger
language plpgsql set search_path = '' as $$
begin
    if tg_op = 'UPDATE' then
        if old.waba_id = new.waba_id and old.organisation_id = new.organisation_id and old.phone_number_id = new.phone_number_id then
            return new;
        end if;
    end if;
    new.requires_customer_activation := true;
    new.customer_activated_at := null;
    new.customer_activated_by := null;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('whatsapp-template:' || new.waba_id, 0));
    if exists(select 1 from public.organisation_whatsapp_connections c
        where c.waba_id = new.waba_id and c.organisation_id <> new.organisation_id)
       or exists(select 1 from public.whatsapp_workspace_templates t
        where t.waba_id = new.waba_id and t.organisation_id <> new.organisation_id) then
        raise exception 'This WhatsApp account belongs to another workspace. Review the account transfer first.' using errcode = '23505';
    end if;
    return new;
end;
$$;
revoke all on function public.guard_customer_whatsapp_waba_binding() from public, anon, authenticated;
create trigger guard_customer_whatsapp_waba_binding
before insert or update of waba_id, organisation_id, phone_number_id on public.organisation_whatsapp_connections
for each row execute function public.guard_customer_whatsapp_waba_binding();

create table public.whatsapp_controlled_tests (
    template_id uuid not null references public.whatsapp_workspace_templates(id) on delete cascade,
    revision integer not null,
    organisation_id uuid not null references public.organisations(id) on delete cascade,
    actor_id uuid not null,
    phone_number_id text not null check (phone_number_id ~ '^[0-9]{1,32}$'),
    message_id uuid,
    outcome text not null default 'requested' check (outcome in ('requested','recorded','unconfirmed')),
    created_at timestamptz not null default now(),
    primary key (template_id, revision)
);
alter table public.whatsapp_controlled_tests enable row level security;
alter table public.whatsapp_controlled_tests force row level security;
revoke all on public.whatsapp_controlled_tests from public, anon, authenticated;
grant select, insert, update on public.whatsapp_controlled_tests to service_role;

-- The reply table deliberately has no direct grant to service_role. This
-- narrow function exposes existence only for a recorded synthetic test.
create function public.has_whatsapp_controlled_reply(
    p_org uuid, p_number text, p_recipient text, p_after timestamptz
) returns boolean language sql stable security definer set search_path = '' as $$
    select exists (
        select 1 from public.whatsapp_controlled_tests t
        join public.organisation_whatsapp_connections c on c.organisation_id = t.organisation_id
        join public.organisation_whatsapp_replies r on r.organisation_id = c.organisation_id and r.phone_number_id = c.phone_number_id
        where t.organisation_id = p_org and t.created_at = p_after and t.phone_number_id = p_number and c.phone_number_id = p_number
          and r.sender_phone = p_recipient and r.created_at > t.created_at
    )
$$;
revoke all on function public.has_whatsapp_controlled_reply(uuid,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.has_whatsapp_controlled_reply(uuid,text,text,timestamptz) to service_role;

commit;
