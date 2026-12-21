import { StatusBadge } from "../../ui/StatusBadge";
import { selectDeliveryChannels, type DeliveryMode } from "../../../../supabase/functions/_shared/communicationRouting";
import { CalendarContacts } from "./CalendarContacts";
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
type Season = { id: string; name: string; status: string };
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
  rsvpCutoff: "0",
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
    profile.isPlatformAdmin ||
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
  const [roster, setRoster] = useState<
    { id: string; name: string; attendance: string }[]
  >([]);
  const [responses, setResponses] = useState<
    Awaited<ReturnType<typeof clubCalendarService.responses>>
  >([]);
  const [responseFilter, setResponseFilter] = useState<ResponseFilter>("all");
  const [responseSearch, setResponseSearch] = useState("");
  const [responseOrder, setResponseOrder] = useState<"name" | "recent">("name");
  const [responseHistory, setResponseHistory] = useState<Awaited<ReturnType<typeof clubCalendarService.responseHistory>>>([]);
  const [eventTab, setEventTab] = useState<"participants" | "attendance" | "history">("participants");
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [eventAction, setEventAction] = useState<"share" | "reminders" | "summary" | "broadcast" | null>(null);
  const [selectedReminderKeys, setSelectedReminderKeys] = useState<string[]>([]);
  const [broadcastPreview, setBroadcastPreview] = useState<Awaited<ReturnType<typeof clubCalendarService.previewEmailBroadcast>> | null>(null);
  const [broadcastLoading, setBroadcastLoading] = useState(false);
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>("automatic");
  const [selectedContacts, setSelectedContacts] = useState<string[]>([]);

  const [participantPicker, setParticipantPicker] = useState<Awaited<ReturnType<typeof clubCalendarService.eventParticipants>> | null>(null);
  const [participantSearch, setParticipantSearch] = useState("");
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
  const responseRate = invited.length
    ? Math.round(invited.filter((row) => row.response).length / invited.length * 100)
    : 0;
  const selectedAudience = broadcastPreview?.filter(row => selectedContacts.includes(row.contactId)) ?? [];
  const reachable = selectedAudience.filter(row => selectDeliveryChannels(deliveryMode, {
    email: row.eligibility === "eligible", whatsapp: false,
  }).length > 0).length;
  const rsvpBadges = { yes: "I'm In", no: "I'm Out", maybe: "Maybe", outstanding: "Awaiting response" } as const;
  const responseTones = { yes: "text-emerald-300", no: "text-red-300", maybe: "text-amber-200", outstanding: "text-slate-200" };
  const responseColors = { yes: "#7bdba0", no: "#e88989", maybe: "#e4c467", outstanding: "#536c55" };
  const counts = responseFilters.slice(1).map(([key, label]) => ({
    key: key as keyof typeof responseTones, label, count: invited.filter(row => responseGroup(row.response) === key).length,
  }));
  const [members, setMembers] = useState<AdminUser[]>([]);
  const [coachTeam, setCoachTeam] = useState("");
  const [coachUser, setCoachUser] = useState("");
  const [coaches, setCoaches] = useState<
    { team_id: string; user_id: string }[]
  >([]);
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
    setSelected(null);
    setForm(null);
    setEditing(null);
    setTeam("all");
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
            .select("id,name,status")
            .eq("organisation_id", org)
            .order("start_date", { ascending: false }),
          supabase
            .from("club_calendar_coaches")
            .select("team_id,user_id")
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
              users.filter((u) => u.active && u.role === "match_official"),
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
  function newEvent(date = `${month}-01`) {
    setEditing(null);
    setForm({
      ...fresh(),
      teamId: team === "all" ? (teams[0]?.id ?? "") : team,
      seasonId:
        seasons.find((s) => s.status === "active")?.id ?? seasons[0]?.id ?? "",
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
      rsvpCutoff: String(e.rsvp_cutoff_minutes ?? 0),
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
      if (editing) {
        await clubCalendarService.edit(editing, form);
        setNotice(
          "Session updated. Previously submitted reminders are retained.",
        );
      } else {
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
  async function open(e: CalendarEvent, refresh = false) {
    const request = ++detailRequest.current;
    if (!refresh) {
      setSelected(e);
      setResponseFilter("all");
      setResponseSearch("");
      setResponseOrder("name");
      setEventTab("participants");
      setParticipantPicker(null);
      setParticipantSearch("");
      setEventAction(null);
      setSelectedReminderKeys([]);
      setRoster([]);
      setResponses([]);
      setResponseHistory([]);
    }
    setDetailsLoading(true);
    setError("");
    try {
      const [a, r, h] = await Promise.all([
        clubCalendarService.attendance(e),
        clubCalendarService.responses(e.id),
        clubCalendarService.responseHistory(e.id),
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
      setResponseHistory(h ?? []);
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
  useEffect(() => {
    const eventId = selected?.id;
    if (!eventId || detailsLoading) return;
    let active = true;
    let refreshing = false;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible" || refreshing) return;
      refreshing = true;
      void Promise.all([clubCalendarService.responses(eventId), clubCalendarService.responseHistory(eventId)])
        .then(([current, history]) => {
          if (active) {
            setResponses(current ?? []);
            setResponseHistory(history ?? []);
          }
        }).catch(() => {}).finally(() => { refreshing = false; });
    }, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, [selected?.id, detailsLoading]);

  async function loadParticipantSelection(eventId: string, members?: string[]) {
    const request = detailRequest.current;
    setBusy(true);
    setError("");
    try {
      const people = await clubCalendarService.eventParticipants(eventId, members);
      if (request !== detailRequest.current) return;
      setParticipantPicker(people);
      if (members) setNotice("Participant selection saved.");
    } catch (error) {
      if (request === detailRequest.current) setError(error instanceof Error ? error.message : "Could not load participants.");
    } finally {
      setBusy(false);
    }
  }

  async function previewBroadcast(eventId: string) {
    const request = detailRequest.current;
    setEventAction("broadcast");
    setBroadcastPreview(null);
    setSelectedContacts([]);
    setBroadcastLoading(true);
    setError("");
    try {
      const audience = await clubCalendarService.previewEmailBroadcast(eventId);
      if (request === detailRequest.current) {
        setBroadcastPreview(audience);
        setSelectedContacts(audience.map(row => row.contactId));
      }
    } catch {
      if (request === detailRequest.current) setError("Email eligibility could not be checked.");
    } finally {
      setBroadcastLoading(false);
    }
  }

  async function remindMaybe(event: CalendarEvent) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const queued = await clubCalendarService.queueMaybeReminders(event.id);
      setNotice(queued ? `${queued} Maybe reminder${queued === 1 ? "" : "s"} queued.` : "No eligible Maybe reminders to queue.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Maybe reminders could not be queued.");
    } finally {
      setBusy(false);
    }
  }

  async function remindOutstanding(event: CalendarEvent, recipients?: string[]) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const queued = await clubCalendarService.queueOutstandingReminders(event.id, recipients);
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
          { organisation_id: org, team_id: coachTeam, user_id: coachUser },
          { onConflict: "team_id,user_id" },
        );
      if (error) throw error;
      setCoaches((v) => [
        ...v.filter((x) => x.team_id !== coachTeam || x.user_id !== coachUser),
        { team_id: coachTeam, user_id: coachUser },
      ]);
      setNotice("Coach calendar access saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to assign coach.");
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
          disabled={!teams.length || !seasons.length}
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
        <div className="grid min-w-[560px] grid-cols-7">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <div
              key={d}
              className="border-b border-white/10 p-2 text-center text-xs font-bold text-slate-400"
            >
              {d}
            </div>
          ))}
          {Array.from({ length: offset + days }, (_, i) => {
            const day = i - offset + 1;
            const date = `${month}-${String(day).padStart(2, "0")}`;
            return (
              <div
                key={i}
                className="min-h-28 border-b border-r border-white/10 p-2"
              >
                {day > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => newEvent(date)}
                      className="mb-2 text-xs font-bold"
                      aria-label={`Add event on ${date}`}
                    >
                      {day}
                    </button>
                    {shown
                      .filter(
                        (e) => calendarDate(e.starts_at, e.timezone) === date,
                      )
                      .map((e) => (
                        <button
                          key={e.id}
                          type="button"
                          onClick={() => void open(e)}
                          className={`mb-1 block w-full rounded-lg p-2 text-left text-xs ${e.status === "cancelled" ? "bg-red-400/10 line-through" : "bg-lime-400/10"}`}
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
                          className="mb-1 rounded-lg bg-blue-400/10 p-2 text-xs"
                        >
                          Match · {f.kickoff_time?.slice(0, 5) || "TBC"}
                          <br />
                          {teamName(f.team_id!)} v{" "}
                          {f.club_opponents?.name || "Opponent"}
                        </div>
                      ))}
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
      {admin && <CalendarContacts organisationId={org} teams={teams} />}
      {admin && (
        <details className="rounded-xl border border-white/10 p-4">
          <summary className="font-bold">Coach access</summary>
          <p className="mt-3 text-sm text-slate-400">
            Invite a coach as Match Official in User Access, then assign their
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
              Coach
              <select
                className={input}
                value={coachUser}
                onChange={(e) => setCoachUser(e.target.value)}
              >
                <option value="">Choose coach</option>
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
              Grant access
            </button>
          </div>
          {coaches.map((c) => (
            <div
              key={`${c.team_id}-${c.user_id}`}
              className="mt-3 flex items-center gap-3 text-sm"
            >
              <span>
                {teamName(c.team_id)} ·{" "}
                {members.find((m) => m.user_id === c.user_id)?.full_name ||
                  c.user_id}
              </span>
              <button
                type="button"
                className={button}
                onClick={() => {
                  void supabase
                    .from("club_calendar_coaches")
                    .delete()
                    .eq("team_id", c.team_id)
                    .eq("user_id", c.user_id)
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
              RSVP closes
              <select className={input} value={form.rsvpCutoff}
                onChange={event => setForm({ ...form, rsvpCutoff: event.target.value })}>
                <option value="0">When the event starts</option>
                <option value="60">1 hour before</option>
                <option value="180">3 hours before</option>
                <option value="1440">24 hours before</option>
                <option value="2880">2 days before</option>
                <option value="10080">7 days before</option>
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
            <button type="button" className="rounded-lg bg-lime-400 px-4 py-2 font-bold text-[#142008]" onClick={() => newEvent()}>+ New session</button>
          </header>
          <p className="text-sm text-slate-400">
            {teamName(selected.team_id)} · {calendarDate(selected.starts_at, selected.timezone)} · {selected.venue || "Venue TBC"} ·{" "}
            {selected.status}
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
            </div>
            <button type="button" className={button} disabled={detailsLoading} onClick={() => void open(selected, true)}>
              {detailsLoading ? "Refreshing…" : "Refresh responses"}
            </button>
            <nav aria-label="Event actions" className="flex flex-wrap gap-2">
              {selected.status === "scheduled" && Date.parse(selected.starts_at) > Date.now() && <button type="button" className={button}
                disabled={busy || detailsLoading} onClick={() => void loadParticipantSelection(selected.id)}>Add Participants</button>}
              <button type="button" className={button} aria-pressed={eventAction === "share"} onClick={() => setEventAction("share")}>Share</button>
              {selected.status === "scheduled" && <button type="button" className={button} aria-pressed={eventAction === "reminders"} onClick={() => setEventAction("reminders")}>Reminders</button>}
              <button type="button" className={button} disabled={broadcastLoading || detailsLoading}
                aria-pressed={eventAction === "broadcast"} onClick={() => void previewBroadcast(selected.id)}>Broadcast preview</button>
              <button type="button" className={button} aria-pressed={eventAction === "summary"} onClick={() => setEventAction("summary")}>Event summary</button>
            </nav>
          </div>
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
                      {row.name}
                    </label>
                    <p className="ml-5 text-xs text-slate-300">{row.guardianCount ? `${row.guardianCount} eligible guardian contacts` : "No eligible guardian contact found"}</p>
                  </li>,
                )}
              </ul>
              <button type="button" className={button} disabled={busy} onClick={() => void loadParticipantSelection(selected.id,
                participantPicker.filter(row => row.selected).map(row => row.id))}>Save participants ({participantPicker.filter(row => row.selected).length})</button>
            </>}
            <button type="button" className={button} disabled={busy} onClick={() => setParticipantPicker(null)}>Close</button>
          </section>}
          {eventAction === "share" && <div className="mt-3 flex flex-wrap gap-2" aria-label="Share event notice">
            <a className={button} target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(shareSessionNotice)}`}>Share on WhatsApp</a>
            <a className={button} href={`mailto:?subject=Club%20session&body=${encodeURIComponent(shareSessionNotice)}`}>Share via email</a>
            {typeof navigator.share === "function" && <button type="button" className={button} onClick={() => void navigator.share({ text: shareSessionNotice })
              .catch((error: unknown) => { if (!(error instanceof DOMException && error.name === "AbortError")) setError("Sharing is unavailable. Use Copy event notice."); })}>Share on this device</button>}
            <button type="button" className={button} onClick={() => void navigator.clipboard.writeText(shareSessionNotice)
              .then(() => setNotice("Privacy-safe event notice copied."))
              .catch(() => setError("The clipboard is unavailable. Use Share via email."))}>Copy event notice</button>
          </div>}
          {eventAction === "reminders" && <div className="mt-3 flex flex-wrap gap-2" aria-label="Email reminders">
            <button type="button" className={button} disabled={busy || detailsLoading || !invited.some(row => !row.response)} onClick={() => void remindOutstanding(selected)}>Remind all outstanding</button>
            <button type="button" className={button} disabled={busy || detailsLoading || !invited.some(row => row.response === "maybe")}
              onClick={() => void remindMaybe(selected)}>Remind Maybe respondents</button>
            <button type="button" className={button} disabled={busy || detailsLoading || !selectedReminderKeys.length} onClick={() => void remindOutstanding(selected, selectedReminderKeys)}>Remind selected ({selectedReminderKeys.length})</button>
          </div>}
          {eventAction === "broadcast" && <section aria-label="Email broadcast eligibility" className="mt-3 space-y-2 text-sm">
            <h4 className="font-semibold">Delivery method and recipients</h4>
            <p>Preview only. WhatsApp RSVP dispatch is unavailable while approval and acceptance are pending.</p>
            <fieldset className="flex flex-wrap gap-3">
              <legend className="pb-1 font-semibold">Delivery method</legend>
              {([["automatic", "Automatic"], ["both", "WhatsApp and email"], ["whatsapp", "WhatsApp only"], ["email", "Email only"]] as const).map(([mode, text]) =>
                <label key={mode} className="flex items-center gap-2">
                  <input type="radio" name="calendar-delivery-mode" checked={deliveryMode === mode} onChange={() => setDeliveryMode(mode)} />
                  {text}
                </label>)}
            </fieldset>
            {broadcastLoading && <p role="status">Checking eligibility…</p>}
            {broadcastPreview && <>
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div><dt>Selected contacts</dt><dd>{selectedAudience.length}</dd></div>
                <div><dt>Reachable</dt><dd>{reachable}</dd></div>
                <div><dt>Email deliveries</dt><dd>{reachable}</dd></div>
                <div><dt>Unreachable</dt><dd>{selectedAudience.length - reachable}</dd></div>
              </dl>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={button} onClick={() => setSelectedContacts(broadcastPreview.map(row => row.contactId))}>Select all contacts</button>
                <button type="button" className={button} onClick={() => setSelectedContacts([])}>Clear selection</button>
              </div>
              <ul className="max-h-64 overflow-y-auto">
                {broadcastPreview.map(row => <li key={row.contactId} className="flex justify-between gap-3 border-b border-white/10 py-2">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={selectedContacts.includes(row.contactId)} onChange={event => {
                      const checked = event.target.checked;
                      setSelectedContacts(ids => checked ? [...ids, row.contactId] : ids.filter(id => id !== row.contactId));
                    }} />
                    {row.name || "Unnamed contact"}
                  </label>
                  <span>{{ eligible: "Eligible", missing_email: "Email missing", email_not_permitted: "Email not permitted",
                    recipient_not_verified: "No eligible participant or verified guardian link" }[row.eligibility]}</span>
                </li>)}
              </ul>
            </>}
          </section>}
          {eventAction === "summary" && <p className="mt-3 text-sm text-slate-300">{invited.length} invited · {responseRate}% responded · {recorded} attendance records</p>}
          {notice && <p role="status" className="mt-2 text-sm text-lime-200">{notice}</p>}
          <dl className="my-4 grid grid-cols-3 gap-2 lg:grid-cols-6">
            {[{ label: "Invited", value: invited.length, tone: "" },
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
            <button type="button" className={button} aria-pressed={eventTab === "participants"} onClick={() => setEventTab("participants")}>Participants ({invited.length})</button>
            <button type="button" className={button} aria-pressed={eventTab === "attendance"} onClick={() => setEventTab("attendance")}>Attendance ({recorded})</button>
            <button type="button" className={button} aria-pressed={eventTab === "history"} onClick={() => setEventTab("history")}>History</button>
          </nav>
          {eventTab === "participants" && <>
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
          !visibleResponses.length ? <p className="text-sm text-slate-400">No invitations match this view.</p> :
            <table style={{ minWidth: 0 }} className="w-full table-fixed text-left text-xs sm:text-sm">
              <thead className="bg-[#1a291b] text-[#a0b39b]"><tr><th className="p-2">Player</th><th className="p-2">Guardian / contact</th><th className="p-2">Response</th><th className="hidden p-2 sm:table-cell">Responded</th></tr></thead>
              <tbody>{visibleResponses.map(row => {
                const state = counts.find(item => item.key === responseGroup(row.response)) ?? counts[counts.length - 1];
                const reminderKey = row.playerId ?? row.contactId;
                return <tr key={reminderKey} className="border-b border-[#30402f]">
                  <td className="break-words p-2 font-semibold">
                    {eventAction === "reminders" && !row.response && <input type="checkbox" className="mr-2"
                      aria-label={`Select ${participantName(row)} for a reminder`}
                      checked={selectedReminderKeys.includes(reminderKey)}
                      onChange={event => {
                        const checked = event.target.checked;
                        setSelectedReminderKeys(keys => checked ? [...keys, reminderKey] : keys.filter(key => key !== reminderKey));
                      }} />}
                    {participantName(row)}
                  </td>
                  <td className="break-words p-2">{row.playerName ? row.contactName : "—"}</td>
                  <td className="p-2"><StatusBadge status={rsvpBadges[state.key]} theme="dark" />
                    {row.responseSource && <small className="ml-1 text-slate-300">{row.responseSource === "whatsapp" ? "WhatsApp" : "Web"}</small>}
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
          {eventTab === "history" && <section className="space-y-3" aria-label="RSVP history">
            <h4 className="font-bold text-lime-200">RSVP history</h4>
            {detailsLoading ? <p role="status" className="text-sm text-slate-300">Loading history…</p>
            : !responseHistory.length ? <p className="text-sm text-slate-300">No response changes have been recorded yet.</p>
            : <ol className="divide-y divide-white/10">{responseHistory.map(entry => {
              const label = (value: string | null) => responseFilters.find(([key]) => key === value)?.[1] ?? "No response";
              return <li key={entry.id} className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm">
                <div className="min-w-0 break-words">
                  <strong>{entry.playerName ?? entry.contactName ?? "Participant"}</strong>
                  <p className="text-slate-300">{label(entry.previousResponse)} → {label(entry.response)}
                    {entry.playerName && entry.contactName ? ` · ${entry.contactName}` : ""}</p>
                </div>
                <time className="text-xs text-slate-300" dateTime={entry.recordedAt}>{calendarDate(entry.recordedAt)}</time>
              </li>;
            })}</ol>}
          </section>}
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
              <span>{p.name}</span>
              <select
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
