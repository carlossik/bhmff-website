"""Run the release checks against the one expected Supabase container in CI."""
import os
from pathlib import Path
import subprocess
import time

ORG = "f2000000-0000-4000-8000-000000000010"
RACE = "f2000000-0000-4000-8000-000000000012"
USER = "f2000000-0000-4000-8000-000000000003"
CLUB = "f2000000-0000-4000-8000-000000000020"


def main():
    assert os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("RUNNER_OS") == "Linux"
    names = subprocess.check_output(["docker", "ps", "--format", "{{.Names}}"], text=True).splitlines()
    expected = "supabase_db_bhmff-phase1-react"
    assert [n for n in names if n.startswith("supabase_db_")] == [expected]
    command = ["docker", "exec", "-i", expected, "psql", "-XqAt",
               "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"]

    def sql(query):
        return subprocess.run(command, input=query, text=True, capture_output=True,
                              timeout=25, check=True).stdout.strip()

    for path in ["tournament_release_fixture.sql", "tournament_release_rls.sql"]:
        result = subprocess.run(command, input=Path("tests/security", path).read_text(encoding="utf-8-sig"),
                                text=True, timeout=30)
        result.check_returncode()
        print(f"Passed {path}")

    def race(first, second, isolation, expected_code=None):
        with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, text=True) as holder:
            waiter = None
            try:
                holder.stdin.write(f"BEGIN ISOLATION LEVEL {isolation}; SET LOCAL statement_timeout = '15s';\n"
                                   f"{first};\n\\echo HOLDING_LOCK\n")
                holder.stdin.flush()
                assert holder.stdout.readline().strip() == "HOLDING_LOCK"
                waiter = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                          stderr=subprocess.PIPE, text=True)
                waiter.stdin.write(f"SET application_name = 'thq_release_race'; BEGIN ISOLATION LEVEL {isolation};\n"
                                   f"SET LOCAL lock_timeout = '12s'; {second}; COMMIT;\n")
                waiter.stdin.flush()
                deadline = time.monotonic() + 8
                while time.monotonic() < deadline:
                    if sql("SELECT EXISTS (SELECT FROM pg_stat_activity WHERE "
                           "application_name = 'thq_release_race' AND wait_event_type = 'Lock');") == "t":
                        break
                    time.sleep(0.1)
                else:
                    raise AssertionError("Second session never waited on a database lock")
                holder.communicate("COMMIT;\n", timeout=10)
                assert holder.returncode == 0
                out, error = waiter.communicate(timeout=15)
                if expected_code is None:
                    assert waiter.returncode == 0, error
                elif waiter.returncode == 0:
                    raise AssertionError("Incompatible change committed")
                else:
                    assert expected_code in error or "40001" in error, error
            finally:
                for process in (holder, waiter):
                    if process is not None and process.poll() is None:
                        process.kill()
                        process.wait()

    for isolation in ("READ COMMITTED", "REPEATABLE READ"):
        race(f"INSERT INTO public.organisation_memberships(organisation_id,user_id,role,active) "
             f"VALUES ('{RACE}','{USER}','delegated_admin',true)",
             f"UPDATE public.organisations SET organisation_type = 'club' WHERE id = '{RACE}'",
             isolation, "23503")
        assert sql(f"SELECT organisation_type FROM public.organisations WHERE id='{RACE}'") == "competition_organiser"
        sql(f"DELETE FROM public.organisation_memberships WHERE organisation_id='{RACE}' AND user_id='{USER}'")
        race(f"UPDATE public.organisations SET organisation_type = 'club' WHERE id = '{RACE}'",
             f"INSERT INTO public.organisation_memberships(organisation_id,user_id,role,active) "
             f"VALUES ('{RACE}','{USER}','delegated_admin',true)", isolation, "23503")
        sql(f"UPDATE public.organisations SET organisation_type='competition_organiser' WHERE id='{RACE}'")

        revoke = f"UPDATE public.organisation_memberships SET active=false WHERE organisation_id='{ORG}' AND user_id='{USER}'"
        assign = f"INSERT INTO public.participant_representative_assignments(organisation_id,user_id,club_id) VALUES ('{ORG}','{USER}','{CLUB}')"
        race(revoke, assign, isolation, "42501")
        sql(f"UPDATE public.organisation_memberships SET active=true WHERE organisation_id='{ORG}' AND user_id='{USER}'")
        # Read-committed revocation must remove an assignment committed by the first session.
        if isolation == "READ COMMITTED":
            race(assign, revoke, isolation)
            sql(f"UPDATE public.organisation_memberships SET active=true WHERE organisation_id='{ORG}' AND user_id='{USER}'")
        assert sql("SELECT count(*) FROM public.participant_representative_assignments") == "0"
        print(f"Passed type transition and revocation races at {isolation}")


if __name__ == "__main__":
    main()
