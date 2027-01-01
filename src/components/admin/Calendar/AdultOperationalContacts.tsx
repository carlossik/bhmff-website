import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "../../../lib/supabaseClient";
import { hasInternationalTelephoneShape } from "../../../../supabase/functions/_shared/internationalTelephone";
import { parseTelephone } from "../../../lib/telephone";
import { InternationalTelephoneInput } from "../../common/InternationalTelephoneInput";

type Option = { id: string; name: string };
type AdultContact = {
  kind: "official" | "player";
  person_id: string;
  label: string;
  phone: string | null;
  consent: boolean | null;
};
type PhoneReview = {
  token: string;
  associations: { id: string; label: string; role: string; guardianLinks: number; whatsappEnabled: boolean }[];
  requiresClubAdmin?: boolean;
};
const identity = (contact: AdultContact) => `${contact.kind}:${contact.person_id}`;
const field = "mt-1 block min-h-11 w-full rounded-lg border border-[var(--thq-admin-border,#526654)] bg-[var(--thq-admin-input,#142019)] px-3 text-[var(--thq-admin-text,#fff)]";

export function AdultOperationalContacts({ organisationId, teams, seasons, organisationCountry }: {
  organisationId: string; teams: Option[]; seasons: Option[]; organisationCountry?: string;
}) {
  const [team, setTeam] = useState("");
  const [season, setSeason] = useState("");
  const [contacts, setContacts] = useState<AdultContact[]>([]);
  const [selected, setSelected] = useState("");
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState("unchanged");
  const [staffAdult, setStaffAdult] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [review, setReview] = useState<PhoneReview>();
  const [arrangement, setArrangement] = useState("");
  const [evidence, setEvidence] = useState("");
  const [verified, setVerified] = useState(false);
  const person = contacts.find((item) => identity(item) === selected);

  function clearReview() {
    setReview(undefined);
    setArrangement("");
    setEvidence("");
    setVerified(false);
  }

  useEffect(() => {
    let active = true;
    setContacts([]);
    setSelected("");
    setPhone("");
    setConsent("unchanged");
    setError("");
    clearReview();
    if (team && season) {
      void supabase.rpc("list_adult_operational_contacts", {
        p_org: organisationId, p_team: team, p_season: season,
      }).then(({ data, error }) => {
        if (!active) return;
        if (error) setError(error.message);
        else setContacts(data ?? []);
      });
    }
    return () => { active = false; };
  }, [organisationId, team, season, revision]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!person || busy) return;
    setError("");
    setStatus("");
    const enteredPhone = phone.trim();
    const parsedPhone = parseTelephone(enteredPhone)?.number;
    const destination = consent === "withdraw" && person.phone === enteredPhone ? enteredPhone : parsedPhone;
    if (!hasInternationalTelephoneShape(enteredPhone) || !destination) {
      setError("Enter a valid international WhatsApp number.");
      return;
    }
    setBusy(true);
    try {
      const scope = {
        p_org: organisationId, p_team: team, p_season: season,
        p_kind: person.kind, p_person: person.person_id, p_phone: destination,
      };
      const withdrawing = consent === "withdraw" && person.phone === destination;
      if (!withdrawing && !review) {
        const result = await supabase.rpc("review_adult_contact_phone", scope);
        if (result.error) throw new Error(result.error.message);
        const current = result.data as PhoneReview;
        if (current.requiresClubAdmin) {
          throw new Error("An active Club Admin must verify the existing number associations.");
        }
        if (current.associations.length) {
          setReview(current);
          return;
        }
      }
      const submit = {
        ...scope, p_consent: consent,
        p_staff_adult: staffAdult,
      };
      const { error } = review && !withdrawing
        ? await supabase.rpc("save_reviewed_adult_operational_contact", {
            ...submit, p_review_token: review.token, p_arrangement: arrangement, p_evidence: evidence.trim(),
          })
        : await supabase.rpc("save_adult_operational_contact", submit);
      if (error?.code === "22023" && error.message === "Review the current number associations before saving") {
        clearReview();
        throw new Error("The number associations changed. Select Save adult contact to review them again.");
      }
      if (error) throw new Error(error.message);
      setStatus("Adult contact saved.");
      setRevision((value) => value + 1);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to save contact.");
    } finally {
      setBusy(false);
    }
  }

  return <details className="mt-3 rounded-xl border border-[var(--thq-admin-border,#526654)] p-4">
    <summary className="cursor-pointer font-bold">Link adult contact</summary>
    <form onSubmit={save} className="mt-3 grid gap-3 sm:grid-cols-2">
      <label>Team<select aria-label="Team" required className={field} disabled={busy} value={team}
        onChange={(event) => { setStatus(""); setSelected(""); clearReview(); setTeam(event.target.value); }}>
        <option value="">Choose team</option>
        {teams.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>Season<select aria-label="Season" required className={field} disabled={busy} value={season}
        onChange={(event) => { setStatus(""); setSelected(""); clearReview(); setSeason(event.target.value); }}>
        <option value="">Choose active season</option>
        {seasons.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label className="sm:col-span-2">Staff member or adult player
        <select aria-label="Staff member or adult player" required className={field} disabled={busy || !contacts.length} value={selected}
          onChange={(event) => {
            const item = contacts.find((contact) => identity(contact) === event.target.value);
            clearReview();
            setStatus(""); setSelected(event.target.value); setPhone(item?.phone ?? ""); setConsent("unchanged"); setStaffAdult(false);
          }}>
          <option value="">Choose an eligible person</option>
          {contacts.map((item) => <option key={identity(item)} value={identity(item)}>
            {item.label} · {item.kind === "player" ? "Adult player" : "Team staff"}
          </option>)}
        </select>
      </label>
      {person && <>
        <InternationalTelephoneInput key={selected} label="WhatsApp number" required fieldClassName={field}
          organisationCountry={organisationCountry} preserveLegacy disabled={busy} value={phone}
          onChange={(value) => { if (value !== phone) clearReview(); setPhone(value); }} />
        <label>WhatsApp consent<select aria-label="WhatsApp consent" className={field} disabled={busy} value={consent}
          onChange={(event) => { if (event.target.value === "withdraw") clearReview(); setConsent(event.target.value); }}>
          <option value="unchanged">Keep current consent</option>
          <option value="grant">Record explicit consent</option>
          <option value="withdraw">Withdraw consent</option>
        </select></label>
        {person.kind === "official" && consent !== "withdraw" &&
          <label className="flex items-center gap-2 sm:col-span-2">
            <input type="checkbox" required checked={staffAdult} disabled={busy}
              onChange={(event) => setStaffAdult(event.target.checked)} />
            I confirm this staff member is an adult.
          </label>}
        <p className="text-sm sm:col-span-2">
          {person.consent === null ? "No consent recorded here." : person.consent ? "Consent recorded." : "WhatsApp disabled."}
          {" "}Changing the number requires fresh consent.
        </p>
        {review && <fieldset className="space-y-3 rounded-lg border border-[var(--thq-admin-border,#526654)] p-3 sm:col-span-2">
          <legend className="px-1 font-bold">Verify existing number associations</legend>
          <p className="text-sm" role="status">Confirm who controls this number and whether it is safe to share before saving.</p>
          <ul className="space-y-1 text-sm">
            {review.associations.map(item => <li key={item.id}>
              {item.label} · {item.role.replaceAll("_"," ")} · {item.guardianLinks} guardian links · {item.whatsappEnabled ? "WhatsApp enabled" : "WhatsApp disabled"}
            </li>)}
          </ul>
          <label>Verified arrangement<select aria-label="Verified arrangement" className={field} required
            disabled={busy} value={arrangement} onChange={event=>setArrangement(event.target.value)}>
            <option value="">Choose arrangement</option>
            <option value="same_adult">Same verified adult, separate roles</option>
            <option value="shared_number">Explicitly verified shared number</option>
          </select></label>
          <label>Verification reference<input required minLength={8} maxLength={200} className={field}
            disabled={busy} value={evidence} onChange={event=>setEvidence(event.target.value)} /></label>
          <p className="text-sm">Use a safeguarding or contact review reference. Leave names, numbers and child details out of this field.</p>
          <label className="flex items-start gap-2">
            <input type="checkbox" required checked={verified} disabled={busy} onChange={event=>setVerified(event.target.checked)} />
            I verified the adult identities and number control, checked each guardian destination, and confirmed there is no number-wide refusal.
          </label>
          <p className="text-sm">Existing contacts, consent and STOP restrictions stay in effect. Leave the number unchanged if you cannot verify every association.</p>
          <button type="button" className="btn secondary min-h-11 rounded-xl px-4" disabled={busy} onClick={clearReview}>
            Cancel review
          </button>
        </fieldset>}
        <button type="submit" disabled={busy || Boolean(review && !verified)} className="btn primary min-h-11 rounded-xl px-4 py-2 font-bold">
          {review ? "Save verified arrangement" : "Save adult contact"}
        </button>
      </>}
      {error && <p className="sm:col-span-2" role="alert">{error}</p>}
      {status && <p className="sm:col-span-2" role="status">{status}</p>}
    </form>
  </details>;
}
