param([switch]$ApplyReviewedMigrations)
$ErrorActionPreference = 'Stop'
$project = 'thq-academy-registration-uat'
$workdir = Join-Path $env:TEMP $project
$database = 'supabase_db_' + $project
$loopback = 'http://127.0.0.1:57321'
$localStatus = supabase status --workdir $workdir -o json 2>$null | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $localStatus.API_URL -ne $loopback -or
    -not $localStatus.ANON_KEY -or -not $localStatus.SERVICE_ROLE_KEY) {
    throw 'Start the dedicated local Academy stack at the pinned loopback URL.'
}

function Invoke-LocalSql([string]$Statement) {
    $Statement | docker exec -i $database psql -U postgres -XqAt -v ON_ERROR_STOP=1
    if ($LASTEXITCODE -ne 0) { throw 'Disposable database command failed.' }
}
if ($ApplyReviewedMigrations) {
    $baseline = Invoke-LocalSql "select to_regprocedure('public.issue_configured_registration_link(uuid,uuid,uuid,timestamptz,text,text,boolean)') is not null and to_regclass('public.club_registration_outcome_events') is null;"
    if ($baseline -ne 't') { throw 'Expected an unreleased migration-064 fixture.' }
    $files = @(
        '20261220006500_registration_communications_scope.sql',
        '20261220006600_registration_outcome_events.sql',
        '20261220006700_registration_outcome_dispatch.sql'
    )
    $body = ($files | ForEach-Object {
        (Get-Content -LiteralPath (Join-Path 'supabase/migrations' $_) -Raw) -replace '(?is)^\s*begin;\s*|\s*commit;\s*$',''
    }) -join [Environment]::NewLine
    Invoke-LocalSql ("begin;`n" + $body + "`nnotify pgrst, 'reload schema';`ncommit;")
}

$env:VITE_SUPABASE_URL = $loopback
$env:VITE_REGISTRATION_PREVIEW_BACKEND_ORIGIN = $loopback
$env:VITE_SUPABASE_ANON_KEY = $localStatus.ANON_KEY
$env:THQ_LOCAL_TEST_SERVICE_KEY = $localStatus.SERVICE_ROLE_KEY
$env:VITE_PARENT_REGISTRATION_PREVIEW = 'true'
$env:VITE_REGISTRATION_AUTH_EMAIL_PREVIEW = 'false'
$env:VITE_REGISTRATION_INVITE_EMAIL_PREVIEW = 'false'
$env:THQ_LOCAL_FULL_STACK = '1'
$env:THQ_ACCEPTANCE_TAGS = '@local-api'
npm.cmd run test:acceptance
exit $LASTEXITCODE
