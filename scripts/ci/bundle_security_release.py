"""Build the release transaction in the disposable checkout after normalisation."""
from pathlib import Path
import os
import re

RELEASE = (
    "participant_representative_assignments",
    "delegated_admin_role_titles",
    "delegated_assignment_role_guard",
    "legacy_player_privacy",
    "delegated_release_guards",
    "delegated_private_boundaries",
)
MIGRATIONS = Path("supabase/migrations")


def bundle(emergency: str) -> None:
    if emergency not in {"present", "absent"}:
        raise ValueError("Choose an explicit emergency policy scenario")
    originals = []
    for name in RELEASE:
        (path,) = MIGRATIONS.glob(f"*_{name}.sql")
        originals.append(path)
    assert originals == sorted(originals), "Release migrations are out of order"
    (invites,) = MIGRATIONS.glob("*_portal_invitation_preparation.sql")
    assert originals[-1] < invites, "Invite preparation must follow the role guards"
    assert [p for p in sorted(MIGRATIONS.glob("*.sql")) if originals[0] <= p <= originals[-1]] == originals

    sql = ["BEGIN;"]
    if emergency == "present":
        sql.append(Path("tests/ci/players_emergency_policy.sql").read_text(encoding="utf-8-sig"))
    for path in originals:
        source = path.read_text(encoding="utf-8-sig")
        body, begins = re.subn(r"(?m)^BEGIN;\s*$", "", source, count=1)
        body, ends = re.subn(r"(?m)^COMMIT;\s*$", "", body, count=1)
        assert begins == ends == 1, f"Expected transaction wrappers in {path}"
        sql.extend([f"-- {path.name}", body])
    sql.append("COMMIT;")
    bundle_path = MIGRATIONS / f"{originals[0].name.split('_', 1)[0]}_ci_security_release.sql"
    with bundle_path.open("x", encoding="utf-8") as stream:
        stream.write("\n".join(sql) + "\n")
    for path in originals:
        path.unlink()
    print(f"Prepared {bundle_path.name} with emergency policy {emergency}")


if __name__ == "__main__":
    if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_OS") != "Linux":
        raise SystemExit("The release bundle requires a disposable GitHub Actions runner")
    bundle(os.environ["THQ_EMERGENCY_POLICY"])
