import { useRsvpDeadline } from "../../../services/useRsvpDeadline";
import { ClubStaffDirectory } from "./ClubStaffDirectory";
import { AvailabilityRecord, TrainingReport } from "./TrainingRecords";
import { StatusBadge } from "../../ui/StatusBadge";
import { CalendarContacts } from "./CalendarContacts";
import { AdultOperationalContacts } from "./AdultOperationalContacts";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useOrganisation } from "../../../context/OrganisationContext";
import { supabase } from "../../../lib/supabaseClient";
import {
  clubCalendarService,
  calendarDate,
  zonedInput,
  type CalendarDraft,
  type CalendarEvent,
} from "../../../services/clubCalendarService";
import { userService } from "../Users/userService";
import type { AdminUser } from "../Users/userTypes";
import { Modal } from "../../common/Modal";
type Team = { id: string; name: string };
type Season = { id: string; name: string; status: string; start_date: string | null; end_date: string | null };
type Fixture = {
  id: string;
  team_id: string | null;
  fixture_date: string;
  kickoff_time: string | null;
  venue_name: string | null;
  status: string;
  club_opponents: { name: string } | null;
};
const responseFilters = [
  ["all", "All"],
  ["yes", "Accepted"],
  ["no", "Declined"],
  ["maybe", "Maybe"],
  ["outstanding", "No response"],
] as const;
type ResponseFilter = (typeof responseFilters)[number][0];

const shareSessionNotice = "A club session is scheduled. Please contact your club for details and confirm your availability via your private invitation.";
const fresh = (): CalendarDraft => ({
  teamId: "",
  seasonId: "",
  title: "",
  type: "training",
  start: "",
  end: "",
  timezone: "Europe/London",
  venue: "",
  notes: "",
  repeat: "none",
  until: "",
  reminder: "1440",
  email: true,
  whatsapp: false,
});
const input =
  "mt-1 w-full rounded-xl border border-white/15 bg-[#0c180f] p-3 text-white";
const button =
  "rounded-xl border border-white/20 px-4 py-2 text-sm font-bold disabled:opacity-50";
export function ClubCalendarManager() {
  const { currentOrganisation, currentRole, profile } = useOrganisation();
  const org = currentOrganisation.id;
  const admin =
    ["super_admin", "competition_manager"].includes(currentRole);
  const [teams, setTeams] = useState<Team[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [team, setTeam] = useState("all");
  const [month, setMonth] = useState(() =>
    new Date().toISOString().slice(0, 7),
  );
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [fixtures, setFixtures] = useState<Fixture[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<CalendarDraft | null>(null);
  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  const [selected, setSelected] = useState<CalendarEvent | null>(null);
  const deadline = Date.parse(selected?.starts_at ?? "") - (selected?.rsvp_cutoff_minutes ?? 0) * 60000;
  const { closed, label: deadlineLabel } = useRsvpDeadline(deadline, selected?.timezone);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [roster, setRoster] = useState<
    { id: string; name: string; attendance: string }[]
  >([]);
  const [responses, setResponses] = useState<
    Awaited<ReturnType<typeof clubCalendarService.responses>>
  >([]);
  const [responseFilter, setResponseFilter] = useState<ResponseFilter>("all");
  const [responseSearch, setResponseSearch] = useState("");
  const [responseOrder, setResponseOrder] = useState<"name" | "recent">("name");
  const [eventTab, setEventTab] = useState<"participants" | "attendance">("participants");
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [participantPicker, setParticipantPicker] = useState<Awaited<ReturnType<typeof clubCalendarService.eventParticipants>> | null>(null);
  const [participantSearch, setParticipantSearch] = useState("");
  const [savedParticipants, setSavedParticipants] = useState<Awaited<ReturnType<typeof clubCalendarService.eventParticipants>> | null>(null);
  const savedParticipantCount = savedParticipants?.length;
  const [emailAudience, setEmailAudience] = useState<Awaited<ReturnType<typeof clubCalendarService.previewRosterEmail>> | null>(null);
  const [emailRecipients, setEmailRecipients] = useState<string[]>([]);
  const [emailConfirmed, setEmailConfirmed] = useState(false);
  const detailRequest = useRef(0);
  const responseGroup = (response: string | null) => response || "outstanding";
  const participantResponses = new Map<string, typeof responses[number]>();
  for (const row of responses) {
    if (!row.response && !["accepted", "dry_run"].includes(row.status)) continue;
    const key = row.playerId ? `player:${row.playerId}` : `contact:${row.contactId}`;
    const previous = participantResponses.get(key);
    if (!previous || (row.respondedAt ?? "") > (previous.respondedAt ?? "")) {
      participantResponses.set(key, row);
    }
  }
  const invited = [...participantResponses.values()];
  const participantName = (row: typeof invited[number]) => row.playerName ?? row.contactName;
  const query = responseSearch.trim().toLocaleLowerCase();
  const visibleResponses = invited.filter((row) =>
    (responseFilter === "all" || responseGroup(row.response) === responseFilter) &&
    (!query || [participantName(row), row.contactName].some(name => name.toLocaleLowerCase().includes(query))),
  ).sort((a, b) => {
    if (responseOrder === "recent") {
      const byResponse = (b.respondedAt ?? "").localeCompare(a.respondedAt ?? "");
      if (byResponse !== 0) return byResponse;
    }
    return participantName(a).localeCompare(participantName(b), "en-GB");
  });
  const recorded = roster.filter(row => row.attendance !== "unknown").length;
  const attendanceRate = roster.length ? Math.round(recorded / roster.length * 100) : 0;
  const respondedCount = invited.filter(row => row.response).length;
  const dispatchedCount = responses.filter(row => row.status === "accepted").length;
  const responseRate = invited.length ? Math.round(respondedCount / invited.length * 100) : 0;
  const responseTones = { yes: "text-emerald-300", no: "text-red-300", maybe: "text-amber-200", outstanding: "text-slate-200" };
  const responseColors = { yes: "#7bdba0", no: "#e88989", maybe: "#e4c467", outstanding: "#536c55" };
  const counts = responseFilters.slice(1).map(([key, label]) => ({
    key: key as keyof typeof responseTones, label, count: invited.filter(row => responseGroup(row.response) === key).length,
  }));
  const [members, setMembers] = useState<AdminUser[]>([]);
  const [duty, setDuty] = useState("coach");
  const [coachTeam, setCoachTeam] = useState("");
  const [coachUser, setCoachUser] = useState("");
  const [coaches, setCoaches] = useState<
    { team_id: string; user_id: string; duty: string }[]
  >([]);
  useEffect(() => {
    if (!selected || selected.organisation_id !== org || selected.status !== "scheduled" ||
        closed || detailsLoading || eventTab !== "participants") return;
    let active = true;
    let pending = false;
    const request = detailRequest.current;
    const refresh = async () => {
      if (pending || document.hidden || request !== detailRequest.current) return;
      pending = true;
      try {
        const latest = await clubCalendarService.responses(selected.id);
        if (active && request === detailRequest.current) setResponses(latest ?? []);
      } catch {
        if (active && request === detailRequest.current) {
          setResponses([]);
          setError("Unable to refresh replies. Check calendar access and refresh responses.");
        }
      } finally { pending = false; }
    };
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [selected, org, closed, detailsLoading, eventTab]);

  const start = `${month}-01T00:00:00Z`;
  const end = new Date(
    Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1),
  ).toISOString();
  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const e = await clubCalendarService.events(
        org,
        new Date(new Date(start).getTime() - 86400000).toISOString(),
        new Date(new Date(end).getTime() + 86400000).toISOString(),
      );
      setEvents(e);
      const f = await supabase
        .from("club_fixtures")
        .select(
          "id,team_id,fixture_date,kickoff_time,venue_name,status,club_opponents(name)",
        )
        .eq("organisation_id", org)
        .gte("fixture_date", start.slice(0, 10))
        .lt("fixture_date", end.slice(0, 10))
        .neq("status", "cancelled");
      if (f.error) throw f.error;
      setFixtures((f.data ?? []) as unknown as Fixture[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load calendar.");
    } finally {
      setBusy(false);
    }
  }, [org, start, end]);
  useEffect(() => {
    detailRequest.current++;
    setSelected(null);
    setForm(null);
    setEditing(null);
    setTeam("all");
    setSelectedDate(null);
    setMembers([]); setCoaches([]); setCoachTeam(""); setCoachUser(""); setDuty("coach");
    setTeams([]);
    setSeasons([]);
    let active = true;
    void (async () => {
      try {
        const [t, s, c] = await Promise.all([
          supabase
            .from("teams")
            .select("id,name")
            .eq("organisation_id", org)
            .order("name"),
          supabase
            .from("club_seasons")
            .select("id,name,status,start_date,end_date")
            .eq("organisation_id", org)
            .order("start_date", { ascending: false }),
          supabase
            .from("club_calendar_coaches")
            .select("team_id,user_id,duty")
            .eq("organisation_id", org),
        ]);
        if (t.error || s.error || c.error) throw t.error || s.error || c.error;
        if (!active) return;
        const allowed = admin
          ? (t.data ?? [])
          : (t.data ?? []).filter((row) =>
              (c.data ?? []).some(
                (a) => a.team_id === row.id && a.user_id === profile.id,
              ),
            );
        setTeams(allowed);
        setSeasons(s.data ?? []);
        setCoaches(c.data ?? []);
        if (admin) {
          const users = await userService.getUsers(org);
          if (active)
            setMembers(
              users.filter((u) => u.active && u.profile_active && u.organisation_id === org && u.role === "match_official"),
            );
        }
      } catch (e) {
        if (active)
          setError(e instanceof Error ? e.message : "Unable to load teams.");
      }
    })();
    return () => {
      active = false;
    };
  }, [org, admin, profile.id]);
  useEffect(() => {
    void load();
  }, [load]);
  const allowedIds = useMemo(() => new Set(teams.map((t) => t.id)), [teams]);
  const shown = events.filter(
    (e) =>
      allowedIds.has(e.team_id) &&
      (team === "all" || e.team_id === team) &&
      calendarDate(e.starts_at, e.timezone).startsWith(month),
  );
  const shownFixtures = fixtures.filter(
    (f) =>
      f.team_id &&
      allowedIds.has(f.team_id) &&
      (team === "all" || f.team_id === team),
  );
  const teamName = (id: string) =>
    teams.find((t) => t.id === id)?.name || "Team";
  const first = new Date(
    Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1),
  );
  const offset = (first.getUTCDay() + 6) % 7;
  const days = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  const defaultZone = fresh().timezone;
  const today = calendarDate(new Date().toISOString(), defaultZone);
  const seasonsForDate = (date: string) => seasons.filter(season =>
    (!season.start_date || season.start_date <= date) &&
    (!season.end_date || date <= season.end_date),
  );
  const firstScheduleDate = seasons
    .map(season => [today, season.start_date ?? today].sort()[1])
    .filter(date => seasonsForDate(date).length > 0)
    .sort()[0];
  const canSchedule = teams.length > 0 && Boolean(firstScheduleDate);
  function newEvent(date = firstScheduleDate) {
    if (!canSchedule || !date || date < today) return;
    const availableSeasons = seasonsForDate(date);
    const season = availableSeasons.find(item => item.status === "active") ?? availableSeasons[0];
    if (!season) return;
    setSelectedDate(date);
    setEditing(null);
    setForm({
      ...fresh(),
      teamId: team === "all" ? (teams[0]?.id ?? "") : team,
      seasonId: season.id,
      start: `${date}T18:00`,
      end: `${date}T19:30`,
    });
  }
  function editEvent(e: CalendarEvent) {
    setEditing(e);
    setSelected(null);
    setForm({
      teamId: e.team_id,
      seasonId: e.season_id,
      title: e.title,
      type: e.event_type,
      start: zonedInput(e.starts_at, e.timezone),
      end: zonedInput(e.ends_at, e.timezone),
      timezone: e.timezone,
      venue: e.venue,
      notes: e.notes,
      repeat: "none",
      until: "",
      cutoff: e.rsvp_cutoff_minutes ?? 0,
      reminder: e.reminder_minutes?.toString() ?? "",
      email: e.reminder_channels.includes("email"),
      whatsapp: e.reminder_channels.includes("whatsapp"),
    });
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setBusy(true);
    setError("");
    try {
      if (form.end <= form.start) throw new Error("End time must be after the start.");
      if (editing) {
        await clubCalendarService.edit(editing, form);
        setNotice(
          "Session updated. Previously submitted reminders are retained.",
        );
      } else {
        const startDate = form.start.slice(0, 10);
        if (startDate < calendarDate(new Date().toISOString(), form.timezone)) {
          throw new Error("Choose today or a future date in the session timezone.");
        }
        const lastDate = form.repeat === "none" ? startDate : form.until || startDate;
        const withinSeason = (date: string) => seasonsForDate(date).some(season => season.id === form.seasonId);
        if (!withinSeason(startDate) || !withinSeason(lastDate)) {
          throw new Error("Choose session dates within the selected season.");
        }
        const count = await clubCalendarService.create(org, form);
        setNotice(`${count} session${count === 1 ? "" : "s"} created.`);
      }
      setForm(null);
      setEditing(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save session.");
    } finally {
      setBusy(false);
    }
  }
  async function open(e: CalendarEvent, refresh = false, tab: "participants" | "attendance" = "participants") {
    if (e.organisation_id !== org || !allowedIds.has(e.team_id)) return;
    const request = ++detailRequest.current;
    if (!refresh) {
      setSelected(e);
      setResponseFilter("all");
      setResponseSearch("");
      setResponseOrder("name");
      setEventTab(tab);
      setParticipantPicker(null);
      setParticipantSearch("");
      setSavedParticipants(null);
      setEmailAudience(null);
      setEmailRecipients([]);
      setEmailConfirmed(false);
      setRoster([]);
      setResponses([]);
    }
    setDetailsLoading(true);
    setError("");
    try {
      const [a, r, people] = await Promise.all([
        clubCalendarService.attendance(e),
        clubCalendarService.responses(e.id),
        clubCalendarService.eventParticipants(e.id).catch(() => null),
      ]);
      if (request !== detailRequest.current) return;
      setRoster(
        a.roster.map((row) => {
          const p = row.club_players as unknown as {
            first_name: string;
            last_name: string;
          } | null;
          return {
            id: row.id,
            name: p ? `${p.first_name} ${p.last_name}` : "Player",
            attendance:
              a.attendance.find((x) => x.squad_member_id === row.id)
                ?.attendance ?? "unknown",
          };
        }),
      );
      setResponses(r ?? []);
      setSavedParticipants(people?.filter(person => person.selected) ?? null);
    } catch (e) {
      if (request === detailRequest.current) {
        setError(e instanceof Error ? e.message : "Unable to load event responses and attendance.");
      }
    } finally {
      if (request === detailRequest.current) setDetailsLoading(false);
    }
  }
  async function cancel(e: CalendarEvent, series = false) {
    setBusy(true);
    try {
      await clubCalendarService.cancel(e, series);
      setSelected(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to cancel session.");
    } finally {
      setBusy(false);
    }
  }
  async function loadParticipantSelection(eventId: string, members?: string[]) {
    const request = detailRequest.current;
    setBusy(true);
    setError("");
    try {
      const people = await clubCalendarService.eventParticipants(eventId, members);
      if (request !== detailRequest.current) return;
      setParticipantPicker(people);
      setSavedParticipants(people.filter(person => person.selected));
      if (members) setNotice("Participant selection saved.");
    } catch (error) {
      if (request === detailRequest.current) setError(error instanceof Error ? error.message : "Could not load participants.");
    } finally {
      setBusy(false);
    }
  }

  async function reviewRosterEmail(eventId: string) {
    const request = detailRequest.current;
    setBusy(true);
    setEmailConfirmed(false);
    setError("");
    try {
      const rows = await clubCalendarService.previewRosterEmail(eventId);
      if (detailRequest.current !== request) return;
      setEmailAudience(rows);
      setEmailRecipients(rows.filter(row => row.status === "eligible").map(row => row.id));
    } catch (error) {
      if (detailRequest.current === request) setError(error instanceof Error ? error.message : "Could not preview email recipients.");
    } finally {
      setBusy(false);
    }
  }

  async function queueRosterEmail(eventId: string) {
    if (busy || closed || deadline <= Date.now() || !emailConfirmed || !emailRecipients.length) return;
    const request = detailRequest.current;
    setBusy(true);
    setEmailConfirmed(false);
    setNotice("");
    setError("");
    try {
      const queued = await clubCalendarService.queueRosterEmail(eventId, emailRecipients);
      if (detailRequest.current !== request) return;
      setEmailAudience(null);
      setEmailRecipients([]);
      setNotice(queued ? `${queued} email invitation${queued === 1 ? "" : "s"} queued for delivery.` : "No eligible email invitations were queued.");
    } catch (error) {
      if (detailRequest.current === request) setError(error instanceof Error ? error.message : "Could not queue email invitations.");
    } finally {
      setBusy(false);
    }
  }

  async function remindOutstanding(event: CalendarEvent) {
    if (busy || closed || deadline <= Date.now() || !window.confirm("Queue email reminders for eligible participants who have not replied?")) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const queued = await clubCalendarService.queueOutstandingReminders(event.id);
      setNotice(queued ? `${queued} email reminder${queued === 1 ? "" : "s"} queued.` : "No eligible outstanding email reminders to queue.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Reminders could not be queued.");
    } finally {
      setBusy(false);
    }
  }
  async function mark(id: string, value: string) {
    if (!selected || detailsLoading) return;
    const request = detailRequest.current;
    try {
      await clubCalendarService.mark(selected.id, id, value);
      if (request === detailRequest.current) {
        setRoster((v) => v.map((x) => (x.id === id ? { ...x, attendance: value } : x)));
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Attendance could not be saved.",
      );
    }
  }
  async function assignCoach() {
    setBusy(true);
    try {
      const { error } = await supabase
        .from("club_calendar_coaches")
        .upsert(
          { organisation_id: org, team_id: coachTeam, user_id: coachUser, duty },
          { onConflict: "team_id,user_id" },
        );
      if (error) throw error;
      setCoaches((v) => [
        ...v.filter((x) => x.team_id !== coachTeam || x.user_id !== coachUser),
        { team_id: coachTeam, user_id: coachUser, duty },
      ]);
      setNotice("Team calendar access saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to assign staff.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-5 font-sans">
      <div className="space-y-5" hidden={Boolean(selected)}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black">Club calendar</h2>
          <p className="mt-2 text-sm text-slate-400">
            Training, matches and club events. Session times use the event’s
            timezone.
          </p>
        </div>
        <button
          type="button"
          className={button}
          onClick={() => newEvent()}
          disabled={!canSchedule}
        >
          + New session
        </button>
      </header>
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-red-400/40 p-3 text-sm text-red-200"
        >
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-lime-300">
          {notice}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-sm">
          Month
          <input
            type="month"
            value={month}
            onChange={(e) => {
              if (e.target.value) setMonth(e.target.value);
            }}
            className={input}
          />
        </label>
        <label className="text-sm">
          Team
          <select
            value={team}
            onChange={(e) => setTeam(e.target.value)}
            className={input}
          >
            <option value="all">All my teams</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={button}
          disabled={busy}
          onClick={() => void load()}
        >
          {busy ? "Loading…" : "Refresh"}
        </button>
      </div>
      {!teams.length && (
        <p className="text-sm text-slate-400">
          {admin
            ? "Add a team and season to start scheduling."
            : "Ask your club administrator to assign your team under Coach access."}
        </p>
      )}
      <div className="overflow-x-auto rounded-2xl border border-white/10">
        <div className="grid grid-cols-7">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <div
              key={d}
              className="border-b border-white/10 px-0.5 py-2 text-center text-[10px] font-bold text-slate-400 sm:text-xs"
            >
              {d}
            </div>
          ))}
          {Array.from({ length: offset + days }, (_, i) => {
            const day = i - offset + 1;
            const date = `${month}-${String(day).padStart(2, "0")}`;
            const past = day > 0 && date < today;
            const selectable = canSchedule && !past && seasonsForDate(date).length > 0;
            return (
              <div
                key={i}
                className={`relative min-h-20 min-w-0 border-b border-r border-white/10 p-0.5 sm:min-h-28 sm:p-2 ${past ? "bg-black/15" : ""} ${day > 0 && !past && selectedDate === date ? "bg-lime-400/10 ring-1 ring-inset ring-lime-300/60" : ""}`}
              >
                {day > 0 && (
                  <>
                    {selectable ? <button
                      type="button"
                      onClick={() => newEvent(date)}
                      className="absolute inset-0 flex cursor-pointer items-start rounded-sm p-0.5 text-left hover:bg-white/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lime-300 sm:p-2"
                      aria-label={`Add event on ${date}`}
                      aria-current={date === today ? "date" : undefined}
                    >
                      <span className={`inline-flex min-w-5 justify-center rounded-full text-xs font-bold ${date === today ? "bg-lime-300 text-[#142008]" : ""}`}>{day}</span>
                    </button> : <span aria-current={date === today ? "date" : undefined}
                      className={`absolute left-0.5 top-0.5 inline-flex min-w-5 justify-center rounded-full text-xs font-bold sm:left-2 sm:top-2 ${date === today ? "bg-lime-300 text-[#142008]" : past ? "text-slate-500" : ""}`}>{day}</span>}
                    <div className="pointer-events-none relative mt-5 sm:mt-6">
                    {shown
                      .filter(
                        (e) => calendarDate(e.starts_at, e.timezone) === date,
                      )
                      .map((e) => (
                        <button
                          key={e.id}
                          type="button"
                          onClick={() => void open(e)}
                          className={`pointer-events-auto mb-1 block w-full min-w-0 wrap-break-word rounded-lg px-1 py-1.5 text-left text-[10px] sm:p-2 sm:text-xs ${e.status === "cancelled" ? "bg-red-400/10 line-through" : "bg-lime-400/10"}`}
                        >
                          {new Intl.DateTimeFormat("en-GB", {
                            timeZone: e.timezone,
                            timeStyle: "short",
                          }).format(new Date(e.starts_at))}{" "}
                          {e.title}
                        </button>
                      ))}
                    {shownFixtures
                      .filter((f) => f.fixture_date === date)
                      .map((f) => (
                        <div
                          key={f.id}
                          className="mb-1 min-w-0 wrap-break-word rounded-lg bg-blue-400/10 px-1 py-1.5 text-[10px] sm:p-2 sm:text-xs"
                        >
                          Match · {f.kickoff_time?.slice(0, 5) || "TBC"}
                          <br />
                          {teamName(f.team_id!)} v{" "}
                          {f.club_opponents?.name || "Opponent"}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <section className="space-y-3">
        <h3 className="text-lg font-bold">Sessions and events</h3>
        {shown.length === 0 && (
          <p className="text-sm text-slate-400">No sessions in this month.</p>
        )}
        {shown.map((e) => (
          <button
            key={e.id}
            type="button"
            onClick={() => void open(e)}
            className="block w-full rounded-xl border border-white/10 p-4 text-left"
          >
            <span className="font-bold">
              {e.title} · {teamName(e.team_id)}
            </span>
            <span className="mt-1 block text-sm text-slate-400">
              {new Intl.DateTimeFormat("en-GB", {
                timeZone: e.timezone,
                dateStyle: "medium",
                timeStyle: "short",
              }).format(new Date(e.starts_at))}{" "}
              · {e.venue || "Venue TBC"} · {e.status}
              {e.series_id ? " · Recurring" : ""}
            </span>
          </button>
        ))}
      </section>
      <TrainingReport key={`attendance-${org}-${profile.id}-${currentRole}`} org={org} teams={teams} seasons={seasons}
        openSession={(event) => void open(event, false, "attendance")} />
      {admin && <ClubStaffDirectory org={org} key={`staff-${org}`} teams={teams}/>}
      {admin && <CalendarContacts organisationId={org} teams={teams} organisationCountry={currentOrganisation.country ?? undefined} />}
      {admin && <AdultOperationalContacts key={`adult-contacts-${org}`} organisationId={org} teams={teams} organisationCountry={currentOrganisation.country ?? undefined}
        seasons={seasons.filter((item) => item.status === "active")} />}
      {admin && (
        <details className="rounded-xl border border-white/10 p-4">
          <summary className="font-bold">Team calendar access</summary>
          <p className="mt-3 text-sm text-slate-400">
            In User Access choose Invite team staff or referee, then assign their
            club team here. They can manage only sessions for assigned teams.
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="text-sm">
              Team
              <select
                className={input}
                value={coachTeam}
                onChange={(e) => setCoachTeam(e.target.value)}
              >
                <option value="">Choose team</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              Calendar duty
              <select className={input} value={duty} onChange={e=>setDuty(e.target.value)}>
                <option value="coach">Coach</option>
                <option value="manager">Team manager</option>
                <option value="official">Club official</option>
              </select>
            </label>
            <label className="text-sm">
              Staff account
              <select
                className={input}
                value={coachUser}
                onChange={(e) => setCoachUser(e.target.value)}
              >
                <option value="">Choose staff account</option>
                {members.map((u) => (
                  <option key={u.user_id} value={u.user_id}>
                    {u.full_name || u.email || u.user_id}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => void assignCoach()}
              disabled={busy || !coachTeam || !coachUser}
              className={button}
            >
              Save team access
            </button>
          </div>
          {coaches.map((c) => (
            <div
              key={`${c.team_id}-${c.user_id}`}
              className="mt-3 flex items-center gap-3 text-sm"
            >
              <span>
                {teamName(c.team_id)} · {c.duty} ·{" "}
                {members.find((m) => m.user_id === c.user_id)?.full_name ||
                  "Inactive account"}
              </span>
              <button
                type="button"
                className={button}
                onClick={() => {
                  void supabase
                    .from("club_calendar_coaches")
                    .delete()
                    .eq("organisation_id", org)
                    .eq("team_id", c.team_id)
                    .eq("user_id", c.user_id)
                    .select("user_id").single()
                    .then(({ error }) => {
                      if (error) setError(error.message);
                      else setCoaches((v) => v.filter((x) => x !== c));
                    });
                }}
              >
                Remove access
              </button>
            </div>
          ))}
        </details>
      )}
      </div>
      {form && (
        <Modal
          title={editing ? "Edit this occurrence" : "Add session or event"}
          onClose={() => {
            setForm(null);
            setEditing(null);
          }}
        >
          <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
            {error && (
              <p role="alert" className="text-sm text-red-200 sm:col-span-2">
                {error}
              </p>
            )}
            <label className="text-sm">
              Title
              <input
                required
                maxLength={160}
                className={input}
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </label>
            <label className="text-sm">
              Type
              <select
                className={input}
                value={form.type}
                onChange={(e) =>
                  setForm({
                    ...form,
                    type: e.target.value as CalendarDraft["type"],
                  })
                }
              >
                <option value="training">Training session</option>
                <option value="club_event">Club event</option>
              </select>
            </label>
            <label className="text-sm">
              Team
              <select
                required
                disabled={!!editing}
                className={input}
                value={form.teamId}
                onChange={(e) => setForm({ ...form, teamId: e.target.value })}
              >
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              Season
              <select
                required
                disabled={!!editing}
                className={input}
                value={form.seasonId}
                onChange={(e) => setForm({ ...form, seasonId: e.target.value })}
              >
                {seasons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              Starts (local time)
              <input
                required
                type="datetime-local"
                min={editing ? undefined : `${calendarDate(new Date().toISOString(), form.timezone)}T00:00`}
                className={input}
                value={form.start}
                onChange={(e) => setForm({ ...form, start: e.target.value })}
              />
            </label>
            <label className="text-sm">
              Ends (local time)
              <input
                required
                type="datetime-local"
                min={form.start}
                className={input}
                value={form.end}
                onChange={(e) => setForm({ ...form, end: e.target.value })}
              />
            </label>
            <label className="text-sm">
              Timezone
              <select
                disabled={!!editing}
                className={input}
                value={form.timezone}
                onChange={(e) => setForm({ ...form, timezone: e.target.value })}
              >
                {[
                  "Europe/London",
                  "Europe/Dublin",
                  "Europe/Paris",
                  "Africa/Accra",
                  "Africa/Lagos",
                  "America/New_York",
                  "UTC",
                ].map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              Venue
              <input
                className={input}
                value={form.venue}
                onChange={(e) => setForm({ ...form, venue: e.target.value })}
              />
            </label>
            <label className="text-sm sm:col-span-2">
              Notes (private)
              <textarea
                className={input}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
              />
            </label>
            {!editing && (
              <>
                <label className="text-sm">
                  Repeat
                  <select
                    className={input}
                    value={form.repeat}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        repeat: e.target.value as CalendarDraft["repeat"],
                      })
                    }
                  >
                    <option value="none">One-off</option>
                    <option value="weekly">Weekly</option>
                    <option value="fortnightly">Every two weeks</option>
                  </select>
                </label>
                {form.repeat !== "none" && (
                  <label className="text-sm">
                    Repeat until
                    <input
                      required
                      type="date"
                      min={form.start.slice(0, 10)}
                      className={input}
                      value={form.until}
                      onChange={(e) =>
                        setForm({ ...form, until: e.target.value })
                      }
                    />
                  </label>
                )}
              </>
            )}
            <label className="text-sm">
              RSVP closes before start
              <select className={input} value={form.cutoff ?? 0}
                onChange={e=>setForm({...form,cutoff:Number(e.target.value)})}>
                {[...new Set([0,30,60,120,720,1440,2880,10080,form.cutoff ?? 0])].map(minutes=>
                  <option key={minutes} value={minutes}>{!minutes?'At session start':minutes%60?minutes+' minutes':minutes/60+' hours'}</option>)}
              </select>
            </label>
            <label className="text-sm">
              Reminder
              <select
                className={input}
                value={form.reminder}
                onChange={(e) => setForm({ ...form, reminder: e.target.value })}
              >
                <option value="">No reminder</option>
                <option value="60">1 hour before</option>
                <option value="120">2 hours before</option>
                <option value="1440">1 day before</option>
                <option value="2880">2 days before</option>
              </select>
            </label>
            <fieldset className="text-sm">
              <legend>Reminder channels</legend>
              <label className="mt-2 flex gap-2">
                <input
                  type="checkbox"
                  checked={form.email}
                  onChange={(e) =>
                    setForm({ ...form, email: e.target.checked })
                  }
                />
                Email
              </label>
              <label className="mt-2 flex gap-2">
                <input
                  type="checkbox"
                  checked={form.whatsapp}
                  onChange={(e) =>
                    setForm({ ...form, whatsapp: e.target.checked })
                  }
                />
                WhatsApp (approved session template required)
              </label>
            </fieldset>
            <p className="text-xs leading-5 text-slate-400 sm:col-span-2">
              Reminders go to active team contacts in Communications who have
              enabled that channel. For juniors, use parent or guardian contact
              details. The scheduled worker must be configured before automatic
              delivery.
            </p>
            <div className="flex gap-3 sm:col-span-2">
              <button type="submit" disabled={busy} className={button}>
                {busy ? "Saving…" : "Save"}
              </button>
              <button
                type="button"
                className={button}
                onClick={() => setForm(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        </Modal>
      )}
      {selected && (
        <section aria-label="Session RSVP dashboard" className="space-y-4">
          <header className="flex flex-wrap justify-between gap-3">
            <div><button type="button" className="text-sm text-lime-300" onClick={() => setSelected(null)}>← Club calendar</button>
              <h2 className="mt-1 text-2xl font-bold">{selected.title}</h2></div>
            <button type="button" className="rounded-lg bg-lime-400 px-4 py-2 font-bold text-[#142008]" disabled={!canSchedule} onClick={() => newEvent()}>+ New session</button>
          </header>
          <p className="text-sm text-slate-400">
            {teamName(selected.team_id)} · {calendarDate(selected.starts_at, selected.timezone)} · {selected.venue || "Venue TBC"} ·{" "}
            <StatusBadge status={selected.status} theme="dark" />
          </p>
          {error && (
            <p role="alert" className="my-3 text-red-200">
              {error}
            </p>
          )}
          <p className="my-3 whitespace-pre-wrap text-sm">{selected.notes}</p>
          {selected.status === "scheduled" && (
            <div className="my-4 flex flex-wrap gap-3">
              <button
                type="button"
                className={button}
                onClick={() => editEvent(selected)}
              >
                Edit this session
              </button>
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => void cancel(selected)}
              >
                Cancel this session
              </button>
              {selected.series_id && (
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => void cancel(selected, true)}
                >
                  Cancel this and later sessions
                </button>
              )}
            </div>
          )}
          <section className="rounded-xl border border-[#30442e] bg-[#142017] p-3 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold">Participants and attendance</h3>
              <p className="mt-1 text-sm text-slate-300">Track replies and record actual attendance separately.</p>
              {selected.status === "scheduled" && <p className="text-sm text-lime-200">{closed ? "RSVP closed" : "RSVP deadline"}: {deadlineLabel}</p>}
            </div>
            {selected.status === "scheduled" && Date.parse(selected.starts_at) > Date.now() && <button type="button"
              className="rounded-xl bg-lime-400 px-4 py-2 text-sm font-bold text-[#142008] disabled:opacity-50"
              disabled={busy || detailsLoading} onClick={() => void loadParticipantSelection(selected.id)}>Add Participants</button>}
            {selected.status === "scheduled" && !closed && (savedParticipantCount ?? 0) > 0 && <button type="button" className={button}
              disabled={busy || detailsLoading} onClick={() => void reviewRosterEmail(selected.id)}>Review email invitations</button>}
            <button type="button" className={button} disabled={detailsLoading} onClick={() => void open(selected, true)}>
              {detailsLoading ? "Refreshing…" : "Refresh responses"}
            </button>
            {selected.status === "scheduled" && !closed && <div className="flex flex-wrap gap-2">
              <button type="button" className={button} disabled={busy || !counts.some(item => item.key === "outstanding" && item.count)} onClick={() => void remindOutstanding(selected)}>Remind outstanding</button>
              <a className={button} target="_blank" rel="noopener noreferrer"
                href={`https://wa.me/?text=${encodeURIComponent(shareSessionNotice)}`}>Share to WhatsApp</a>
              <button type="button" className={button} onClick={() => void navigator.clipboard.writeText(shareSessionNotice)
                .then(() => setNotice("Group-safe session notice copied."))
                .catch(() => setError("The clipboard is unavailable. Use Share to WhatsApp."))}>Copy invitation</button>
            </div>}
          </div>
          {!closed && emailAudience && <section className="mt-4 space-y-3 rounded-xl border border-white/15 p-3" aria-label="Review email invitations">
            <h4 className="font-semibold">Email invitation recipients</h4>
            <ul className="max-h-64 overflow-y-auto">
              {emailAudience.map(row => <li key={row.id} className="border-b border-white/10 py-2 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" disabled={busy || row.status !== "eligible"} checked={emailRecipients.includes(row.id)}
                    onChange={event => {
                      const checked = event.target.checked;
                      setEmailConfirmed(false);
                      setEmailRecipients(ids => checked ? [...ids, row.id] : ids.filter(id => id !== row.id));
                    }} />
                  {row.name}
                </label>
                <p className="ml-5 text-xs text-slate-300">{{
                  eligible: `${row.emailRecipients} eligible ${row.recipientType === "guardian" ? "guardian" : "direct"} email contact(s)`,
                  closed: "Invitation period closed", responded: "Already responded", already_queued_or_invited: "Already queued or invited",
                  no_eligible_email: "No eligible email contact",
                }[row.status]}</p>
              </li>)}
            </ul>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={emailConfirmed}
              disabled={busy || !emailRecipients.length} onChange={event => setEmailConfirmed(event.target.checked)} />
              I confirm email invitations for the selected participants.</label>
            <button type="button" className={button} disabled={busy || !emailConfirmed || !emailRecipients.length}
              onClick={() => void queueRosterEmail(selected.id)}>Queue email invitations ({emailRecipients.length})</button>
            <button type="button" className={button} disabled={busy} onClick={() => setEmailAudience(null)}>Close preview</button>
          </section>}
          {participantPicker && <section className="mt-4 space-y-3 rounded-xl border border-white/15 p-3" aria-label="Select event participants">
            <h4 className="font-semibold">Select squad members</h4>
            <p className="text-sm text-slate-300">Save who is taking part in this event. Communications recipients are checked separately.</p>
            {!participantPicker.length && <p className="text-sm">Add players in Squad for this team and season, then reopen Add Participants.</p>}
            {participantPicker.length > 0 && <>
              <label className="block text-sm">Search squad
                <input className={input} type="search" value={participantSearch} onChange={event => setParticipantSearch(event.target.value)} />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={button} disabled={busy} onClick={() => setParticipantPicker(rows => rows?.map(row => ({ ...row, selected: true })) ?? null)}>Select all</button>
                <button type="button" className={button} disabled={busy} onClick={() => setParticipantPicker(rows => rows?.map(row => ({ ...row, selected: false })) ?? null)}>Clear selection</button>
              </div>
              <ul className="max-h-72 space-y-1 overflow-y-auto">
                {participantPicker.filter(row => row.name.toLowerCase().includes(participantSearch.trim().toLowerCase())).map(row =>
                  <li key={row.id} className="rounded-lg bg-white/5 p-2">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" disabled={busy} checked={row.selected} onChange={event => {
                        const checked = event.target.checked;
                        setParticipantPicker(rows => rows?.map(item => item.id === row.id ? { ...item, selected: checked } : item) ?? null);
                      }} />
                      {row.name}{row.squadNumber !== null ? ` — Squad #${row.squadNumber}` : ""}
                    </label>
                    <p className="ml-5 text-xs text-slate-300">{row.recipientType === "player" ? "Direct contact" : row.guardianCount ? `${row.guardianCount} eligible guardian contacts` : "No eligible guardian contact found"}
                      {" · "}Email: {row.emailRecipients} · WhatsApp: {row.whatsappRecipients}</p>
                  </li>,
                )}
              </ul>
              <p className="text-sm font-semibold">{participantPicker.filter(row => row.selected).length} of {participantPicker.length} players selected</p>
              <p className="text-xs text-slate-300">Recipient counts reflect available contact details and consent. WhatsApp RSVP also requires template approval and sending readiness.</p>
              <button type="button" className={button} disabled={busy} onClick={() => void loadParticipantSelection(selected.id,
                participantPicker.filter(row => row.selected).map(row => row.id))}>Save participants ({participantPicker.filter(row => row.selected).length})</button>
            </>}
            <button type="button" className={button} disabled={busy} onClick={() => setParticipantPicker(null)}>Close</button>
          </section>}
          {notice && <p role="status" className="mt-2 text-sm text-lime-200">{notice}</p>}
          <dl aria-label="Event participation totals" className="my-4 grid grid-cols-2 gap-2 md:grid-cols-4">
            {[
              ["Selected participants", savedParticipantCount ?? "—"],
              ["Invitations dispatched", dispatchedCount],
              ["Participants responded", respondedCount],
              ["Attendance recorded", `${recorded} / ${roster.length}`],
            ].map(([label, value]) => <div key={label} className="min-w-0 rounded-lg bg-[#1b2a1c] p-3">
              <dt className="text-xs text-slate-300">{label}</dt><dd className="mt-1 text-xl font-bold">{value}</dd>
            </div>)}
          </dl>
          <p className="text-xs text-slate-300">Dispatch counts provider-accepted invitations, excluding dry runs. A participant may have more than one invitation.</p>
          <dl className="my-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {[
              ...counts.map(item => ({ label: item.label, value: item.count, tone: responseTones[item.key] })),
              { label: "Response rate", value: responseRate + "%", tone: "text-lime-200" }].map(item =>
              <div key={item.label} className="min-w-0 rounded-lg border border-[#30462c] bg-[#1b2a1c] p-2 sm:p-3">
                <dt className="text-xs text-[#a0b39b]">{item.label}</dt>
                <dd className={`mt-1 text-2xl font-bold ${item.tone}`}>{item.value}</dd>
              </div>)}
          </dl>
          <div role="img" aria-label={counts.map(item => `${item.label}: ${item.count}`).join(", ")}
            className="mb-4 flex h-2.5 overflow-hidden rounded-full bg-[#29392a]">
            {counts.map(item => <span key={item.key} style={{ flexGrow: item.count, backgroundColor: responseColors[item.key] }} />)}
          </div>
          <dl className="my-4 grid grid-cols-2 gap-2 rounded-lg border border-[#30462c] p-3 sm:grid-cols-4">
            <div><dt className="text-xs text-slate-300">Present</dt><dd className="text-lg font-bold text-emerald-300">{roster.filter(row => row.attendance === "present").length}</dd></div>
            <div><dt className="text-xs text-slate-300">Absent</dt><dd className="text-lg font-bold text-red-300">{roster.filter(row => row.attendance === "absent").length}</dd></div>
            <div><dt className="text-xs text-slate-300">Not recorded</dt><dd className="text-lg font-bold">{roster.length - recorded}</dd></div>
            <div><dt className="text-xs text-slate-300">Attendance progress</dt><dd className="text-lg font-bold">{recorded} / {roster.length} ({attendanceRate}%)</dd></div>
          </dl>
          <nav aria-label="Event records" className="mb-4 flex flex-wrap gap-2 border-b border-[#30462c] pb-3">
            <button type="button" className={button} aria-pressed={eventTab === "participants"} onClick={() => setEventTab("participants")}>Participants{savedParticipantCount === undefined ? "" : ` (${savedParticipantCount})`}</button>
            <button type="button" className={button} aria-pressed={eventTab === "attendance"} onClick={() => setEventTab("attendance")}>Attendance ({recorded})</button>
          </nav>
          {eventTab === "participants" && <>
          <AvailabilityRecord key={selected.id} event={selected} admin={admin}
            people={savedParticipants ?? []} refresh={()=>open(selected,true)}/>
          <section className="mb-4 rounded-lg border border-white/10 p-3" aria-label="Saved participant roster">
            <h4 className="text-sm font-semibold">Selected participants</h4>
            {savedParticipants && savedParticipants.length > 0
              ? <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">{savedParticipants.map(person =>
                  <li key={person.id}>{person.name}</li>)}</ul>
              : <p className="mt-1 text-sm text-slate-300">{savedParticipants ? "No players selected for this event." : "Saved roster unavailable."}</p>}
          </section>
          <h4 className="mb-2 text-sm font-semibold">Invitation responses</h4>
          <div className="mb-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_12rem]">
            <label className="text-xs text-slate-300">Search participants
              <input type="search" value={responseSearch} onChange={event => setResponseSearch(event.target.value)} className={input} placeholder="Player or guardian name" />
            </label>
            <label className="text-xs text-slate-300">Sort participants
              <select value={responseOrder} onChange={event => setResponseOrder(event.target.value === "recent" ? "recent" : "name")} className={input}>
                <option value="name">Player name (A–Z)</option>
                <option value="recent">Latest response</option>
              </select>
            </label>
          </div>
          <div className="mb-3 flex flex-wrap gap-2" aria-label="RSVP response filters">
            {responseFilters.map(([filter, label]) => (
              <button key={filter} type="button" className={`rounded-lg border border-[#40513b] px-3 py-2 text-xs font-semibold ${responseFilter === filter ? "bg-lime-300 text-black" : ""}`}
                aria-pressed={responseFilter === filter} onClick={() => setResponseFilter(filter)}>{label}</button>
            ))}
          </div>
          {detailsLoading ? <p role="status" className="text-sm text-slate-300">Loading participant responses…</p> :
          !visibleResponses.length ? <p className="text-sm text-slate-400">{invited.length ? "No invitation responses match this filter." : "No RSVP activity recorded yet."}</p> :
            <table style={{ minWidth: 0 }} className="w-full table-fixed text-left text-xs sm:text-sm">
              <thead className="bg-[#1a291b] text-[#a0b39b]"><tr><th className="p-2">Player</th><th className="p-2">Guardian / contact</th><th className="p-2">Response</th><th className="hidden p-2 sm:table-cell">Responded</th></tr></thead>
              <tbody>{visibleResponses.map(row => {
                const state = counts.find(item => item.key === responseGroup(row.response)) ?? counts[counts.length - 1];
                return <tr key={row.playerId ?? row.contactId} className="border-b border-[#30402f]">
                  <td className="break-words p-2 font-semibold">{row.playerName ?? row.contactName}</td>
                  <td className="break-words p-2">{row.playerName ? row.contactName : "—"}</td>
                  <td className="p-2"><span className={`rounded bg-[#243328] px-1.5 py-1 font-semibold ${responseTones[state.key]}`}>{state.label}</span>
                    {row.respondedAt && <small className="mt-1 block text-[#a0b39b] sm:hidden">{calendarDate(row.respondedAt)}</small>}</td>
                  <td className="hidden break-words p-2 sm:table-cell">{row.respondedAt ? calendarDate(row.respondedAt) : "—"}</td>
                </tr>;
              })}</tbody>
            </table>}
          {responses.length > 0 && <details className="mt-3 text-sm">
            <summary>Delivery details by channel</summary>
            {responses.map((r) => (
              <p key={`${r.contactId}:${r.playerId ?? ""}:${r.channel}`}>
                {r.contactName}{r.playerName ? ` · ${r.playerName}` : ""} · {r.channel} · {r.status}
                {r.error ? ` · ${r.error}` : ""}
              </p>
            ))}
          </details>}
          </>}
          {eventTab === "attendance" && <section className="mt-5" aria-label="Actual attendance">
            <h4 className="mb-3 font-bold text-lime-200">Record actual attendance</h4>
          {detailsLoading && <p role="status" className="text-sm text-slate-300">Loading attendance…</p>}
          {!detailsLoading && roster.length === 0 && (
            <p className="text-sm text-slate-400">
              No active squad members for this team and season.
            </p>
          )}
          {roster.map((p) => (
            <label
              key={p.id}
              className="mb-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 p-3 text-sm"
            >
              <span>{p.name}{" "}
                <StatusBadge status={p.attendance} label={p.attendance === "unknown" ? "Not recorded" : undefined} theme="dark" />
              </span>
              <select aria-label={`Attendance for ${p.name}`}
                value={p.attendance}
                disabled={detailsLoading}
                onChange={(e) => void mark(p.id, e.target.value)}
                className="rounded-lg bg-[#0c180f] p-2"
              >
                {["unknown", "present", "absent", "late", "excused"].map(
                  (a) => (
                    <option key={a} value={a}>{a === "unknown" ? "Not recorded" : a[0].toUpperCase() + a.slice(1)}</option>
                  ),
                )}
              </select>
            </label>
          ))}
          </section>}
          </section>
        </section>
      )}
    </div>
  );
}
