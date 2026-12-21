begin;

-- Ordinary creation uses the authenticated, security-invoker Calendar API.
-- Existing rows and privileged import paths are outside this INSERT policy.
create policy calendar_ordinary_creation_dates
on public.club_calendar_events
as restrictive
for insert to authenticated
with check (
    (starts_at at time zone timezone)::date >= (statement_timestamp() at time zone timezone)::date
    and exists (
        select 1
        from public.club_seasons s
        where s.id = club_calendar_events.season_id
          and s.organisation_id = club_calendar_events.organisation_id
          and (s.start_date is null or (club_calendar_events.starts_at at time zone club_calendar_events.timezone)::date >= s.start_date)
          and (s.end_date is null or (club_calendar_events.starts_at at time zone club_calendar_events.timezone)::date <= s.end_date)
    )
);

commit;
