begin;
create table public.platform_inbound_email (
    provider_id uuid primary key,
    message_id text,
    reference_ids text[] not null default '{}',
    thread_key text generated always as (coalesce(reference_ids[1], message_id, provider_id::text)) stored,
    reply_to text[] not null default '{}',
    attachments jsonb not null default '[]'::jsonb check (jsonb_typeof(attachments) = 'array'),
    skipped_attachments integer not null default 0 check (skipped_attachments >= 0),
    sender text not null,
    recipients text[] not null,
    subject text not null,
    body_text text,
    received_at timestamptz not null
);
create index platform_inbound_email_received_idx
    on public.platform_inbound_email (received_at desc, provider_id desc);
create index platform_inbound_email_thread_idx
    on public.platform_inbound_email (thread_key, received_at, provider_id);

create table public.platform_inbound_email_read (
    user_id uuid not null references auth.users(id) on delete cascade,
    email_id uuid not null references public.platform_inbound_email(provider_id) on delete cascade,
    primary key (user_id, email_id)
);
alter table public.platform_inbound_email enable row level security;
alter table public.platform_inbound_email_read enable row level security;
revoke all on public.platform_inbound_email, public.platform_inbound_email_read from public, anon, authenticated;
grant select, insert on public.platform_inbound_email, public.platform_inbound_email_read to service_role;
commit;
