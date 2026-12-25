const statuses = ['passed', 'failed', 'skipped', 'blocked', 'unexecuted'];

function summarise(checks) {
  const counts = Object.fromEntries(statuses.map(status => [status, 0]));
  for (const check of checks) counts[check.status]++;
  return { counts, complete: checks.length > 0 && counts.passed === checks.length };
}

export function buildMultiSportReport({ catalogue, results, sports }) {
  const observed = new Map();
  const ids = new Set(catalogue.map(check => check.id));
  if (ids.size !== catalogue.length) throw new Error('Duplicate scenario ID');
  for (const { id, status } of results) {
    if (!ids.has(id) || observed.has(id) || !statuses.includes(status)) {
      throw new Error('Invalid or duplicate scenario result');
    }
    observed.set(id, status);
  }

  const checks = catalogue.map(check => ({
    ...check,
    status: observed.get(check.id) ?? 'unexecuted',
  }));
  const shared = checks.filter(check => check.scope === 'shared');
  const crossSport = checks.filter(check => check.scope === 'cross-sport');
  const sportResults = sports.map(({ id, supported, releaseApproved }) => {
    const dedicated = checks.filter(check => check.scope === 'sport' && check.sport === id);
    const applicable = check => check.sports?.includes(id);
    const readiness = supported
      ? (releaseApproved && [dedicated, shared.filter(applicable), crossSport.filter(applicable)]
        .every(group => summarise(group).complete) ? 'ready' : 'blocked')
      : 'unsupported';
    return { id, readiness, ...summarise(dedicated) };
  });
  const overall = summarise(checks);
  return {
    checks,
    overall,
    readiness: overall.complete && sportResults.some(sport => sport.readiness === 'ready')
      && sportResults.every(sport => sport.readiness !== 'blocked') ? 'ready' : 'blocked',
    shared: summarise(shared),
    crossSport: summarise(crossSport),
    sports: sportResults,
    modules: Object.fromEntries([...new Set(checks.map(check => check.module))]
      .map(module => [module, summarise(checks.filter(check => check.module === module))])),
  };
}
