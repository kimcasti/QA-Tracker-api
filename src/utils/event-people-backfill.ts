const EVENT_UID = 'api::test-plan.test-plan';
const MEMBERSHIP_UID = 'api::organization-membership.organization-membership';
const EXTERNAL_UID = 'api::external-participant.external-participant';
const PAGE_SIZE = 500;

export type BackfillEvent = {
  documentId: string;
  organizationDocumentId: string | null;
  owner?: string | null;
  attendees?: string | null;
  ownerId?: string | null;
  attendeeIds?: unknown;
};

export type DirectoryCandidate = { id: string; name: string };

export type EventBackfillReport = {
  documentId: string;
  linked: number;
  ambiguous: number;
  unmatched: number;
  // Only filled for --verbose: they are personal data.
  ambiguousNames: string[];
  unmatchedNames: string[];
};

export type EventBackfillUpdate = {
  documentId: string;
  data: { ownerId?: string; attendeeIds?: string[] };
};

export type BackfillPlan = {
  updates: EventBackfillUpdate[];
  reports: EventBackfillReport[];
  totals: { scanned: number; eventsToUpdate: number; linked: number; ambiguous: number; unmatched: number };
};

const normalizeName = (value: string) => value.trim().toLowerCase();

function buildLookup(candidates: DirectoryCandidate[]) {
  const lookup = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    const key = normalizeName(candidate.name || '');
    if (!key) continue;
    if (!lookup.has(key)) lookup.set(key, new Set());
    lookup.get(key)!.add(candidate.id);
  }
  return lookup;
}

type Resolution = { status: 'linked'; id: string } | { status: 'ambiguous' } | { status: 'unmatched' };

function resolveName(lookup: Map<string, Set<string>>, name: string): Resolution {
  const ids = lookup.get(normalizeName(name));
  if (!ids || ids.size === 0) return { status: 'unmatched' };
  if (ids.size > 1) return { status: 'ambiguous' };
  return { status: 'linked', id: [...ids][0] };
}

/**
 * Pure planner. It only fills `ownerId` / `attendeeIds` while they are null, matching a name
 * exactly (ignoring case and outer spaces) with ONE person of the event's own organization.
 * It never proposes a change to texts, date, time or zone, and running it again over the
 * result plans nothing.
 */
export function planEventPeopleBackfill(
  events: BackfillEvent[],
  directories: Map<string, DirectoryCandidate[]>,
): BackfillPlan {
  const lookups = new Map<string, Map<string, Set<string>>>();
  const lookupFor = (organizationDocumentId: string) => {
    if (!lookups.has(organizationDocumentId)) {
      lookups.set(organizationDocumentId, buildLookup(directories.get(organizationDocumentId) ?? []));
    }
    return lookups.get(organizationDocumentId)!;
  };

  const plan: BackfillPlan = {
    updates: [],
    reports: [],
    totals: { scanned: events.length, eventsToUpdate: 0, linked: 0, ambiguous: 0, unmatched: 0 },
  };

  for (const event of events) {
    if (!event.organizationDocumentId) continue;
    const lookup = lookupFor(event.organizationDocumentId);
    const report: EventBackfillReport = {
      documentId: event.documentId, linked: 0, ambiguous: 0, unmatched: 0, ambiguousNames: [], unmatchedNames: [],
    };
    const data: EventBackfillUpdate['data'] = {};

    const count = (name: string, resolution: Resolution) => {
      if (resolution.status === 'linked') report.linked += 1;
      else if (resolution.status === 'ambiguous') { report.ambiguous += 1; report.ambiguousNames.push(name); }
      else { report.unmatched += 1; report.unmatchedNames.push(name); }
    };

    const owner = (event.owner ?? '').trim();
    if ((event.ownerId === null || event.ownerId === undefined) && owner) {
      const resolution = resolveName(lookup, owner);
      count(owner, resolution);
      if (resolution.status === 'linked') data.ownerId = resolution.id;
    }

    const names = (event.attendees ?? '').split(',').map(name => name.trim()).filter(Boolean);
    if ((event.attendeeIds === null || event.attendeeIds === undefined) && names.length > 0) {
      const ids = new Set<string>();
      for (const name of names) {
        const resolution = resolveName(lookup, name);
        count(name, resolution);
        if (resolution.status === 'linked') ids.add(resolution.id);
      }
      if (ids.size > 0) data.attendeeIds = [...ids];
    }

    if (report.linked + report.ambiguous + report.unmatched === 0) continue;
    plan.reports.push(report);
    plan.totals.linked += report.linked;
    plan.totals.ambiguous += report.ambiguous;
    plan.totals.unmatched += report.unmatched;
    if (Object.keys(data).length > 0) {
      plan.updates.push({ documentId: event.documentId, data });
      plan.totals.eventsToUpdate += 1;
    }
  }

  return plan;
}

type BackfillStrapi = { documents: (uid: any) => any };

async function findAll(strapi: BackfillStrapi, uid: string, params: Record<string, unknown>) {
  const rows: any[] = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const page = await strapi.documents(uid).findMany({ ...params, sort: ['id:asc'], start, limit: PAGE_SIZE });
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
}

export async function loadOrganizationDirectories(strapi: BackfillStrapi) {
  const directories = new Map<string, DirectoryCandidate[]>();
  const add = (organizationDocumentId: string | undefined, candidate: DirectoryCandidate) => {
    if (!organizationDocumentId || !candidate.name) return;
    if (!directories.has(organizationDocumentId)) directories.set(organizationDocumentId, []);
    directories.get(organizationDocumentId)!.push(candidate);
  };

  const memberships = await findAll(strapi, MEMBERSHIP_UID, {
    filters: { isActive: true, organization: { status: 'active' } },
    populate: { user: true, organization: { fields: ['documentId'] } },
  });
  for (const membership of memberships) {
    const user = membership.user;
    if (!user?.id) continue;
    add(membership.organization?.documentId, {
      id: String(user.id),
      name: (user.username || '').trim() || (user.email || '').trim(),
    });
  }

  const externals = await findAll(strapi, EXTERNAL_UID, {
    populate: { organization: { fields: ['documentId'] } },
  });
  for (const participant of externals) {
    add(participant.organization?.documentId, {
      id: `external:${participant.documentId}`,
      name: (participant.name || '').trim(),
    });
  }

  return directories;
}

export async function runEventPeopleBackfill(options: {
  strapi: BackfillStrapi;
  apply: boolean;
  verbose: boolean;
  print: (line: string) => void;
}) {
  const { strapi, apply, verbose, print } = options;
  const rows = await findAll(strapi, EVENT_UID, {
    fields: ['documentId', 'owner', 'attendees', 'ownerId', 'attendeeIds'],
    populate: { organization: { fields: ['documentId'] } },
  });
  const events: BackfillEvent[] = rows.map(row => ({
    documentId: row.documentId,
    organizationDocumentId: row.organization?.documentId ?? null,
    owner: row.owner,
    attendees: row.attendees,
    ownerId: row.ownerId,
    attendeeIds: row.attendeeIds,
  }));

  const plan = planEventPeopleBackfill(events, await loadOrganizationDirectories(strapi));

  print(`Mode: ${apply ? 'APPLY' : 'dry run (nothing is written; pass --apply to save)'}`);
  for (const report of plan.reports) {
    let line = `${report.documentId}: linked=${report.linked} ambiguous=${report.ambiguous} unmatched=${report.unmatched}`;
    if (verbose) {
      if (report.ambiguousNames.length) line += ` ambiguousNames=${JSON.stringify(report.ambiguousNames)}`;
      if (report.unmatchedNames.length) line += ` unmatchedNames=${JSON.stringify(report.unmatchedNames)}`;
    }
    print(line);
  }

  if (apply) {
    for (const update of plan.updates) {
      await strapi.documents(EVENT_UID).update({ documentId: update.documentId, data: update.data });
    }
  }

  print(
    `Events scanned=${plan.totals.scanned} ${apply ? 'updated' : 'to update'}=${plan.totals.eventsToUpdate} ` +
    `linked=${plan.totals.linked} ambiguous=${plan.totals.ambiguous} unmatched=${plan.totals.unmatched}`,
  );
  return plan;
}
