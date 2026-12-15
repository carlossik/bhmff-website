alter table public.platform_customer_messages add column provider_failure jsonb;

create function public.finish_platform_whatsapp_rejection(
    p_message_id uuid, p_status text, p_http_status integer,
    p_code integer, p_subcode integer, p_trace_id text, p_kind text default 'http_rejection'
) returns void language sql set search_path = ''
as $$
    update public.platform_customer_messages
    set status = p_status,
        provider_failure = jsonb_strip_nulls(jsonb_build_object(
            'kind', p_kind, 'http_status', p_http_status,
            'code', case when p_code > 0 then p_code end,
            'subcode', case when p_subcode > 0 then p_subcode end,
            'trace_id', case when p_trace_id ~ '^[A-Za-z0-9_-]{8,40}$' then p_trace_id end
        ))
    where id = p_message_id and status = 'sending' and channel = 'whatsapp'
      and p_status in ('failed', 'unconfirmed')
      and ((p_kind = 'http_rejection' and p_http_status between 100 and 599)
        or (p_kind in ('timeout','transport_error','invalid_response') and p_status='unconfirmed'
          and (p_http_status is null or p_http_status between 100 and 599)));
$$;
revoke all on function public.finish_platform_whatsapp_rejection(uuid,text,integer,integer,integer,text,text)
    from public, anon, authenticated;
grant execute on function public.finish_platform_whatsapp_rejection(uuid,text,integer,integer,integer,text,text)
    to service_role;
