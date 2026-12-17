/**
 * Extended MCP tool definitions and dispatcher for SDK 1.1.0 endpoints.
 *
 * Tools defined here cover absences, absence types, contracts, organizations
 * (and their members), team/project member management, todos, rates, tags,
 * and full CRUD for notes/expenses/pauses.
 *
 * The tool list (src/tool-definitions.ts) includes EXTENDED_TOOL_DEFINITIONS,
 * and the server's tool-call dispatch falls back to dispatchExtendedTool()
 * before reporting an unknown tool.
 */
import type { TimesheetClient } from '@timesheet/sdk';
import {
  formatAbsenceResultResponse,
  formatRecordResultResponse,
  intToHexColor,
  personName,
  toAbsenceCard,
  type AbsenceCardAction,
  type RecordCard,
  type RecordCardAction,
} from './mcp-app-helpers.js';

type ToolHandler = (client: TimesheetClient, args: any) => Promise<unknown>;

interface ToolEntry {
  definition: Record<string, unknown>;
  handler: ToolHandler;
}

const STR = { type: 'string' as const };
const NUM = { type: 'number' as const };
const BOOL = { type: 'boolean' as const };
const ARR_STR = { type: 'array' as const, items: { type: 'string' as const } };

function describe(text: string) {
  return { ...STR, description: text };
}

/**
 * Result of a write tool: the text for the model, the fields it returned before, and the
 * ResultCard confirmation card ("Tag created", "Contract suspended").
 */
function recordOk(text: string, legacy: Record<string, unknown>, action: RecordCardAction, record: RecordCard) {
  return formatRecordResultResponse(text, action, record, legacy);
}

/**
 * The record as it was before a delete or removal, so the card can name it. A failed read
 * leaves the card without a name and never stops the delete.
 */
async function before<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch {
    return undefined;
  }
}

/** A stored color as "#rrggbb": an integer from the API or a hex string. */
function hexColor(value: unknown): string | undefined {
  if (typeof value === 'number') return intToHexColor(value);
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : undefined;
}

/** What a note, expense or break belongs to: its time entry's project, when the API embeds it. */
function entryContext(entity: any): string[] {
  const project = entity?.task?.project?.title;
  return project ? [project] : [];
}

/** A break's length in seconds, or undefined while it runs. */
function pauseSeconds(pause: any): number | undefined {
  const start = Date.parse(pause?.startDateTime ?? '');
  const end = Date.parse(pause?.endDateTime ?? '');
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? Math.round((end - start) / 1000) : undefined;
}

/** The fields an update sent, as key and value, for the card's detail line. */
function changedFields(args: Record<string, unknown>): Array<{ key: string; value: string }> {
  return Object.entries(args)
    .filter(([, value]) => value !== undefined && value !== null && typeof value !== 'object')
    .map(([key, value]) => ({ key, value: String(value) }));
}

/**
 * Returns a JSON-stringified payload as MCP text content, with optional
 * structured payload. Used for read-only tools.
 */
function jsonOk(data: unknown, summary?: string) {
  return {
    content: [
      {
        type: 'text',
        text: summary ? `${summary}\n${JSON.stringify(data, null, 2)}` : JSON.stringify(data, null, 2),
      },
    ],
    structuredContent: data as Record<string, unknown>,
  };
}

/**
 * Result for the absence tools, rendered by the ResultCard widget. The absence type is looked up
 * when the absence carries only its id, so the card can name it ("Vacation"). `legacy` keeps the
 * structured fields each tool returned before at the top level.
 */
async function absenceResult(
  client: TimesheetClient,
  organizationId: string,
  absence: any,
  action: AbsenceCardAction,
  text: string,
  legacy: Record<string, unknown>
) {
  let type = null;
  if (!absence.absenceType && absence.absenceTypeId) {
    type = await client.absenceTypes.get(organizationId, absence.absenceTypeId).catch(() => null);
  }
  return formatAbsenceResultResponse(text, action, toAbsenceCard(absence, type, organizationId), legacy);
}

/**
 * An absence without its attachment (documentationUrl, fileName, fileUri). A sick note is health
 * data, which ChatGPT's directory forbids an app to collect or process, so the tools neither send
 * nor return it; the apps handle attachments.
 */
function withoutAttachment(absence: any): any {
  const rest = { ...absence };
  delete rest.documentationUrl;
  delete rest.fileName;
  delete rest.fileUri;
  return rest;
}

/**
 * The organization fields the tools return. The subscription (billing contact, payment state)
 * stays out: no workflow here needs it, and ChatGPT's review counts it as excessive data.
 */
function organizationFields(org: any) {
  return compact({
    id: org?.id,
    name: org?.name,
    description: org?.description,
    color: org?.color,
    aiChatEnabled: org?.aiChatEnabled,
    permission: org?.permission,
    former: org?.former,
  });
}

// openWorldHint stays false for tools confined to the user's own Timesheet account, as ChatGPT's
// review asks; only tools that reach any email address, such as an invite, set it.
const READ_ANNOT = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const WRITE_ANNOT = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const DESTRUCT_ANNOT = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
// An update overwrites existing values, which the MCP spec counts as destructive (only additive
// changes are not). ChatGPT's tool scan flags updates marked otherwise.
const UPDATE_ANNOT = DESTRUCT_ANNOT;
const INVITE_ANNOT = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };

/**
 * Convert "snake_case_name" → "Snake Case Name", reordering verb-suffixes to
 * front (e.g. absence_list → "List Absences") and pluralizing list nouns.
 */
function humanTitle(name: string): string {
  if (name.endsWith('_file_url')) {
    const noun = name.slice(0, -'_file_url'.length).split('_').map(cap).join(' ');
    return `Get ${noun} File URL`;
  }
  const VERBS = new Set([
    'list', 'get', 'create', 'update', 'delete',
    'add', 'remove', 'approve', 'reject', 'cancel',
    'activate', 'suspend', 'reactivate', 'terminate',
    'close', 'reopen',
  ]);
  const parts = name.split('_');
  const last = parts[parts.length - 1];
  if (parts.length >= 2 && VERBS.has(last)) {
    parts.pop();
    let noun = parts.map(cap).join(' ');
    if (last === 'list') noun = pluralize(noun);
    return `${cap(last)} ${noun}`;
  }
  return parts.map(cap).join(' ');
}
function cap(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}
function pluralize(noun: string): string {
  if (!noun) return noun;
  if (/(s|x|z|ch|sh)$/i.test(noun)) return `${noun}es`;
  if (/[^aeiou]y$/i.test(noun)) return `${noun.slice(0, -1)}ies`;
  return `${noun}s`;
}
/** Standard structured-content shape for write operations. */
const WRITE_OUTPUT_SCHEMA = {
  type: 'object' as const,
  properties: {
    id: { type: 'string' as const, description: 'Resource ID' },
    success: { type: 'boolean' as const },
    deletedId: { type: 'string' as const },
  },
  additionalProperties: true,
};

/** Standard structured-content shape for list operations. */
const LIST_OUTPUT_SCHEMA = {
  type: 'object' as const,
  properties: {
    items: { type: 'array' as const, items: { type: 'object' as const, additionalProperties: true } },
    totalCount: { type: 'number' as const, description: 'Total items across all pages' },
  },
  additionalProperties: true,
};

interface AddOptions {
  /** Mark as idempotent (2025-11-25 annotation; ignored when readOnlyHint=true). */
  idempotent?: boolean;
  /** Override the default output schema. Pass null to omit. */
  outputSchema?: Record<string, unknown> | null;
  /** Override the title derived from the name. */
  title?: string;
}

/** Strip undefined keys so the SDK doesn't serialize them. */
function compact<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as Partial<T>;
}

const tools: ToolEntry[] = [];

/**
 * Tool-name suffixes that map to idempotent operations under MCP 2025-11-25's
 * `idempotentHint` annotation. Deletes are idempotent (same end state),
 * state transitions are idempotent (re-approving an approved absence is a
 * no-op), and full-replacement updates are idempotent. Creates/adds are not.
 */
const IDEMPOTENT_SUFFIXES = new Set([
  'delete', 'remove',
  'update',
  'approve', 'reject', 'cancel',
  'activate', 'suspend', 'reactivate', 'terminate',
  'close', 'reopen',
]);

function add(
  name: string,
  description: string,
  inputProperties: Record<string, unknown>,
  required: string[],
  annotations: Record<string, boolean>,
  handler: ToolHandler,
  opts: AddOptions = {}
) {
  const title = opts.title ?? humanTitle(name);
  const readOnly = annotations.readOnlyHint === true;
  const suffix = name.split('_').pop()!;
  const idempotent = opts.idempotent ?? IDEMPOTENT_SUFFIXES.has(suffix);
  const finalAnnotations: Record<string, unknown> = {
    ...annotations,
    title,
    ...(idempotent && !readOnly ? { idempotentHint: true } : {}),
  };

  // Default output schema: list-shape for `_list`, write-shape otherwise.
  // Read-of-single (get) tools omit outputSchema (response shape is the entity).
  let outputSchema: Record<string, unknown> | undefined;
  if (opts.outputSchema === null) {
    outputSchema = undefined;
  } else if (opts.outputSchema) {
    outputSchema = opts.outputSchema;
  } else if (name.endsWith('_list')) {
    outputSchema = LIST_OUTPUT_SCHEMA;
  } else if (!readOnly) {
    outputSchema = WRITE_OUTPUT_SCHEMA;
  }

  tools.push({
    definition: {
      name,
      title,
      description,
      inputSchema: {
        type: 'object',
        properties: inputProperties,
        ...(required.length ? { required } : {}),
      },
      ...(outputSchema ? { outputSchema } : {}),
      annotations: finalAnnotations,
    },
    handler,
  });
}

// ============================================================================
// Absences (org-scoped)
// ============================================================================
add(
  'absence_list',
  'List absences in an organization. Filter by contract, user, type, status, date range.',
  {
    organizationId: describe('Organization ID'),
    contractId: STR,
    userId: STR,
    absenceTypeId: STR,
    status: STR,
    startDate: describe('Start date (YYYY-MM-DD)'),
    endDate: describe('End date (YYYY-MM-DD)'),
    year: NUM,
    excludeRejectedCancelled: BOOL,
    teamId: STR,
    search: STR,
    limit: NUM,
    page: NUM,
  },
  ['organizationId'],
  READ_ANNOT,
  async (client, args) => {
    const { organizationId, ...params } = args;
    const page = await client.absences.search(organizationId, compact(params));
    return jsonOk({ items: page.items.map(withoutAttachment), totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} absences.`);
  }
);

add(
  'absence_get',
  'Get a single absence by ID.',
  { organizationId: STR, id: STR },
  ['organizationId', 'id'],
  READ_ANNOT,
  async (client, args) => {
    const absence = withoutAttachment(await client.absences.get(args.organizationId, args.id));
    return absenceResult(client, args.organizationId, absence, 'viewed', JSON.stringify(absence, null, 2), absence as any);
  }
);

add(
  'absence_create',
  'Create a new absence (vacation, sick leave, etc.).',
  {
    organizationId: STR,
    contractId: STR,
    absenceTypeId: STR,
    startDateTime: describe('Start date/time (ISO 8601)'),
    endDateTime: describe('End date/time (ISO 8601)'),
    fullDay: BOOL,
    reason: describe('Short note for the approver, such as "Family trip". Never a diagnosis or other health details.'),
  },
  ['organizationId', 'contractId', 'absenceTypeId', 'startDateTime', 'endDateTime'],
  WRITE_ANNOT,
  async (client, args) => {
    const { organizationId, ...data } = withoutAttachment(args);
    const absence = await client.absences.create(organizationId, data);
    return absenceResult(client, organizationId, absence, 'requested',
      `Absence created (ID: ${absence.id}, status: ${absence.status ?? '-'})`, { id: absence.id, status: absence.status });
  }
);

add(
  'absence_update',
  'Update an absence.',
  {
    organizationId: STR,
    id: STR,
    startDateTime: STR,
    endDateTime: STR,
    fullDay: BOOL,
    reason: describe('Short note for the approver, such as "Family trip". Never a diagnosis or other health details.'),
  },
  ['organizationId', 'id'],
  UPDATE_ANNOT,
  async (client, args) => {
    const { organizationId, id, ...data } = withoutAttachment(args);
    const absence = await client.absences.update(organizationId, id, compact(data));
    return absenceResult(client, organizationId, absence, 'updated',
      `Absence ${absence.id} updated.`, { id: absence.id, status: absence.status });
  }
);

add(
  'absence_delete',
  'Delete an absence.',
  { organizationId: STR, id: STR },
  ['organizationId', 'id'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const absence: any = await before(() => client.absences.get(args.organizationId, args.id));
    await client.absences.delete(args.organizationId, args.id);
    return recordOk(`Absence ${args.id} deleted.`, { deletedId: args.id }, 'deleted', {
      type: 'absence',
      name: absence?.absenceType?.name,
      color: hexColor(absence?.absenceType?.color),
      date: absence?.startDateTime,
    });
  }
);

add(
  'absence_approve',
  'Approve a pending absence.',
  { organizationId: STR, id: STR },
  ['organizationId', 'id'],
  WRITE_ANNOT,
  async (client, args) => {
    const a = await client.absences.approve(args.organizationId, args.id);
    return absenceResult(client, args.organizationId, a, 'approved',
      `Absence ${a.id} approved (status: ${a.status ?? '-'}).`, { id: a.id, status: a.status });
  }
);

add(
  'absence_reject',
  'Reject a pending absence with a reason.',
  { organizationId: STR, id: STR, reason: STR },
  ['organizationId', 'id', 'reason'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const a = await client.absences.reject(args.organizationId, args.id, { reason: args.reason });
    return absenceResult(client, args.organizationId, a, 'rejected',
      `Absence ${a.id} rejected.`, { id: a.id, status: a.status });
  }
);

add(
  'absence_cancel',
  'Cancel an absence with a reason.',
  { organizationId: STR, id: STR, reason: STR },
  ['organizationId', 'id', 'reason'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const a = await client.absences.cancel(args.organizationId, args.id, { reason: args.reason });
    return absenceResult(client, args.organizationId, a, 'cancelled',
      `Absence ${a.id} cancelled.`, { id: a.id, status: a.status });
  }
);

// ============================================================================
// Absence Types
// ============================================================================
add(
  'absence_type_list',
  'List absence types for an organization (vacation, sick, etc.).',
  { organizationId: STR, limit: NUM, page: NUM, search: STR },
  ['organizationId'],
  READ_ANNOT,
  async (client, args) => {
    const { organizationId, ...params } = args;
    const page = await client.absenceTypes.list(organizationId, compact(params));
    return jsonOk({ items: page.items, totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} absence types.`);
  }
);

add(
  'absence_type_get',
  'Get a single absence type.',
  { organizationId: STR, id: STR },
  ['organizationId', 'id'],
  READ_ANNOT,
  async (client, args) => jsonOk(await client.absenceTypes.get(args.organizationId, args.id))
);

add(
  'absence_type_create',
  'Create a new absence type.',
  {
    organizationId: STR,
    code: STR,
    name: STR,
    description: STR,
    color: NUM,
    paid: BOOL,
    requiresApproval: BOOL,
    requiresDocumentation: BOOL,
    maxConsecutiveDays: NUM,
    minNoticeDays: NUM,
    countryCode: STR,
  },
  ['organizationId', 'code', 'name'],
  WRITE_ANNOT,
  async (client, args) => {
    const { organizationId, ...data } = args;
    const t = await client.absenceTypes.create(organizationId, data);
    return recordOk(`Absence type "${t.name}" created (ID: ${t.id}).`, { id: t.id, name: t.name }, 'created', {
      type: 'absenceType',
      name: t.name,
      color: hexColor(t.color),
    });
  }
);

add(
  'absence_type_update',
  'Update an absence type.',
  {
    organizationId: STR,
    id: STR,
    code: STR,
    name: STR,
    description: STR,
    color: NUM,
    paid: BOOL,
    requiresApproval: BOOL,
    requiresDocumentation: BOOL,
    maxConsecutiveDays: NUM,
    minNoticeDays: NUM,
  },
  ['organizationId', 'id'],
  UPDATE_ANNOT,
  async (client, args) => {
    const { organizationId, id, ...data } = args;
    const t = await client.absenceTypes.update(organizationId, id, compact(data));
    return recordOk(`Absence type ${t.id} updated.`, { id: t.id, name: t.name }, 'updated', {
      type: 'absenceType',
      name: t.name,
      color: hexColor(t.color),
    });
  }
);

add(
  'absence_type_delete',
  'Delete an absence type.',
  { organizationId: STR, id: STR },
  ['organizationId', 'id'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const type: any = await before(() => client.absenceTypes.get(args.organizationId, args.id));
    await client.absenceTypes.delete(args.organizationId, args.id);
    return recordOk(`Absence type ${args.id} deleted.`, { deletedId: args.id }, 'deleted', {
      type: 'absenceType',
      name: type?.name,
      color: hexColor(type?.color),
    });
  }
);

// ============================================================================
// Contracts (org-scoped)
// ============================================================================
add(
  'contract_list',
  'List employment contracts in an organization.',
  {
    organizationId: STR,
    userId: STR,
    status: STR,
    search: STR,
    limit: NUM,
    page: NUM,
  },
  ['organizationId'],
  READ_ANNOT,
  async (client, args) => {
    const { organizationId, userId, ...params } = args;
    const page = await client.contracts.list(organizationId, compact({ ...params, user: userId }));
    return jsonOk({ items: page.items, totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} contracts.`);
  }
);

add(
  'contract_get',
  'Get a single contract.',
  { organizationId: STR, id: STR },
  ['organizationId', 'id'],
  READ_ANNOT,
  async (client, args) => jsonOk(await client.contracts.get(args.organizationId, args.id))
);

// Contracts store work days as seven characters from Monday: 1 is a work day, 0 a day off.
const WORK_DAYS = describe('Work days from Monday to Sunday as seven characters, 1 for a work day and 0 for a day off, such as "1111100" for Monday to Friday');

add(
  'contract_create',
  'Create a new employment contract.',
  {
    organizationId: STR,
    name: STR,
    userId: STR,
    validFrom: STR,
    validTo: STR,
    workDays: WORK_DAYS,
    weeklyHours: NUM,
    dailyHours: NUM,
    salaryType: STR,
    salaryAmount: NUM,
    salaryCurrency: STR,
    vacationDaysAnnual: NUM,
    countryCode: STR,
    timezone: STR,
  },
  ['organizationId', 'name', 'userId'],
  WRITE_ANNOT,
  async (client, args) => {
    const { organizationId, ...data } = args;
    const c = await client.contracts.create(organizationId, data);
    return recordOk(`Contract "${c.name}" created (ID: ${c.id}).`, { id: c.id, name: c.name, status: c.status }, 'created', {
      type: 'contract',
      name: c.name,
      context: [personName((c as any).member)].filter(Boolean) as string[],
    });
  }
);

add(
  'contract_update',
  'Update a contract.',
  {
    organizationId: STR,
    id: STR,
    name: STR,
    validFrom: STR,
    validTo: STR,
    workDays: WORK_DAYS,
    weeklyHours: NUM,
    dailyHours: NUM,
    salaryType: STR,
    salaryAmount: NUM,
    salaryCurrency: STR,
    vacationDaysAnnual: NUM,
  },
  ['organizationId', 'id'],
  UPDATE_ANNOT,
  async (client, args) => {
    const { organizationId, id, ...data } = args;
    const c = await client.contracts.update(organizationId, id, compact(data));
    return recordOk(`Contract ${c.id} updated.`, { id: c.id, name: c.name }, 'updated', {
      type: 'contract',
      name: c.name,
      context: [personName((c as any).member)].filter(Boolean) as string[],
    });
  }
);

add(
  'contract_delete',
  'Delete a contract.',
  { organizationId: STR, id: STR },
  ['organizationId', 'id'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const contract: any = await before(() => client.contracts.get(args.organizationId, args.id));
    await client.contracts.delete(args.organizationId, args.id);
    return recordOk(`Contract ${args.id} deleted.`, { deletedId: args.id }, 'deleted', {
      type: 'contract',
      name: contract?.name,
      context: [personName(contract?.member)].filter(Boolean) as string[],
    });
  }
);

const CONTRACT_DONE = { activate: 'activated', suspend: 'suspended', reactivate: 'reactivated', terminate: 'terminated' } as const;

for (const action of ['activate', 'suspend', 'reactivate', 'terminate'] as const) {
  add(
    `contract_${action}`,
    `${action.charAt(0).toUpperCase()}${action.slice(1)} a contract.`,
    { organizationId: STR, id: STR },
    ['organizationId', 'id'],
    action === 'suspend' || action === 'terminate' ? DESTRUCT_ANNOT : WRITE_ANNOT,
    async (client, args) => {
      const c = await client.contracts[action](args.organizationId, args.id);
      const done = CONTRACT_DONE[action];
      return recordOk(`Contract ${c.id} ${done} (status: ${c.status ?? '-'}).`, { id: c.id, status: c.status }, done, {
        type: 'contract',
        name: c.name,
        context: [personName((c as any).member)].filter(Boolean) as string[],
      });
    }
  );
}

// ============================================================================
// Organizations + Members
// ============================================================================
add(
  'organization_list',
  'List organizations the current user belongs to.',
  {
    search: STR,
    limit: NUM,
    page: NUM,
    includeFormer: {
      ...BOOL,
      description:
        'Also list the organizations the user has a contract in but left, marked former, after the current ones. Their absences and balances stay readable.',
    },
  },
  [],
  READ_ANNOT,
  async (client, args) => {
    const page = await client.organizations.search(compact(args));
    return jsonOk({ items: page.items.map(organizationFields), totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} organizations.`);
  }
);

add(
  'organization_get',
  'Get a single organization by ID.',
  { id: STR },
  ['id'],
  READ_ANNOT,
  async (client, args) => jsonOk(organizationFields(await client.organizations.get(args.id)))
);

add(
  'organization_create',
  'Create a new organization.',
  { name: STR, description: STR, color: NUM, aiChatEnabled: BOOL },
  ['name'],
  WRITE_ANNOT,
  async (client, args) => {
    const org = await client.organizations.create(args);
    return recordOk(`Organization "${org.name}" created (ID: ${org.id}).`, { id: org.id, name: org.name }, 'created', {
      type: 'organization',
      name: org.name,
      color: hexColor(org.color),
    });
  }
);

add(
  'organization_update',
  'Update an organization.',
  { id: STR, name: STR, description: STR, color: NUM, aiChatEnabled: BOOL },
  ['id'],
  UPDATE_ANNOT,
  async (client, args) => {
    const { id, ...data } = args;
    const org = await client.organizations.update(id, compact(data));
    return recordOk(`Organization ${org.id} updated.`, { id: org.id, name: org.name }, 'updated', {
      type: 'organization',
      name: org.name,
      color: hexColor(org.color),
    });
  }
);

add(
  'organization_delete',
  'Delete an organization (irreversible).',
  { id: STR },
  ['id'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const org: any = await before(() => client.organizations.get(args.id));
    await client.organizations.delete(args.id);
    return recordOk(`Organization ${args.id} deleted.`, { deletedId: args.id }, 'deleted', {
      type: 'organization',
      name: org?.name,
      color: hexColor(org?.color),
    });
  }
);

add(
  'organization_member_list',
  'List members of an organization.',
  {
    organizationId: STR,
    deleted: BOOL,
    former: { ...BOOL, description: 'Only former members: no active organization permission and no active team membership' },
    search: STR,
    limit: NUM,
    page: NUM,
  },
  ['organizationId'],
  READ_ANNOT,
  async (client, args) => {
    const { organizationId, ...params } = args;
    const page = await client.organizations.listMembers(organizationId, compact(params));
    return jsonOk({ items: page.items, totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} members.`);
  }
);

add(
  'organization_member_get',
  'Get a single organization member.',
  { organizationId: STR, memberId: STR },
  ['organizationId', 'memberId'],
  READ_ANNOT,
  async (client, args) => jsonOk(await client.organizations.getMember(args.organizationId, args.memberId))
);

add(
  'organization_member_add',
  'Add (invite) a member to an organization.',
  {
    organizationId: STR,
    email: STR,
    firstname: STR,
    lastname: STR,
    admin: BOOL,
    invoicing: BOOL,
    billing: BOOL,
  },
  ['organizationId', 'email'],
  INVITE_ANNOT,
  async (client, args) => {
    const { organizationId, ...data } = args;
    const m = await client.organizations.addMember(organizationId, data);
    return recordOk(`Member ${m.email} added.`, { id: m.id, email: m.email }, (m as any).invited ? 'invited' : 'added', {
      type: 'organizationMember',
      name: personName(m as any),
    });
  }
);

add(
  'organization_member_update',
  "Update an organization member's permissions.",
  { organizationId: STR, memberId: STR, admin: BOOL, invoicing: BOOL, billing: BOOL },
  ['organizationId', 'memberId'],
  UPDATE_ANNOT,
  async (client, args) => {
    const { organizationId, memberId, ...data } = args;
    const m = await client.organizations.updateMember(organizationId, memberId, compact(data));
    return recordOk(`Member ${m.id} updated.`, { id: m.id, email: m.email }, 'updated', {
      type: 'organizationMember',
      name: personName(m as any),
    });
  }
);

add(
  'organization_member_remove',
  'Remove a member from an organization. Use invited:true to permanently delete an invited (not-yet-activated) member.',
  { organizationId: STR, memberId: STR, invited: BOOL },
  ['organizationId', 'memberId'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const member: any = await before(() => client.organizations.getMember(args.organizationId, args.memberId));
    if (args.invited) {
      await client.organizations.removeInvitedMember(args.organizationId, args.memberId);
    } else {
      await client.organizations.removeMember(args.organizationId, args.memberId);
    }
    return recordOk(`Member ${args.memberId} removed.`, { deletedId: args.memberId }, 'removed', {
      type: 'organizationMember',
      name: personName(member),
    });
  }
);

// ============================================================================
// Team Members
// ============================================================================
add(
  'team_member_list',
  'List members of a team.',
  {
    teamId: STR,
    status: STR,
    withoutMe: BOOL,
    deleted: BOOL,
    autoJoinProjects: {
      ...BOOL,
      description: 'Only members who join new projects automatically (true) or only the others (false)',
    },
    search: STR,
    limit: NUM,
    page: NUM,
  },
  ['teamId'],
  READ_ANNOT,
  async (client, args) => {
    const { teamId, ...rest } = args;
    const page = await client.teams.listMembers(teamId, { teamId, ...compact(rest) });
    return jsonOk({ items: page.items, totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} team members.`);
  }
);

add(
  'team_member_get',
  'Get a single team member.',
  { teamId: STR, memberId: STR },
  ['teamId', 'memberId'],
  READ_ANNOT,
  async (client, args) => jsonOk(await client.teams.getMember(args.teamId, args.memberId))
);

add(
  'team_member_add',
  'Add (invite) a member to a team.',
  {
    teamId: STR,
    email: STR,
    firstname: STR,
    lastname: STR,
    employeeId: STR,
    role: describe('Permission role (owner, manager, member)'),
  },
  ['teamId', 'email'],
  INVITE_ANNOT,
  async (client, args) => {
    const { teamId, role, ...data } = args;
    const m = await client.teams.addMember(teamId, {
      ...data,
      permission: role ? { role } : undefined,
    });
    return recordOk(`Team member ${m.email} added.`, { id: m.id, email: m.email }, (m as any).invited ? 'invited' : 'added', {
      type: 'teamMember',
      name: personName(m as any),
    });
  }
);

add(
  'team_member_update',
  "Update a team member's profile or permissions.",
  {
    teamId: STR,
    memberId: STR,
    firstname: STR,
    lastname: STR,
    employeeId: STR,
    role: STR,
    activate: BOOL,
    autoJoinProjects: BOOL,
  },
  ['teamId', 'memberId'],
  UPDATE_ANNOT,
  async (client, args) => {
    const { teamId, memberId, role, ...data } = args;
    const m = await client.teams.updateMember(teamId, memberId, {
      ...compact(data),
      permission: role ? { role } : undefined,
    });
    return recordOk(`Team member ${m.id} updated.`, { id: m.id, email: m.email }, 'updated', {
      type: 'teamMember',
      name: personName(m as any),
    });
  }
);

add(
  'team_member_remove',
  'Remove a member from a team. Use invited:true to permanently delete an invited (not-yet-activated) member.',
  { teamId: STR, memberId: STR, invited: BOOL },
  ['teamId', 'memberId'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const member: any = await before(() => client.teams.getMember(args.teamId, args.memberId));
    if (args.invited) {
      await client.teams.removeInvitedMember(args.teamId, args.memberId);
    } else {
      await client.teams.removeMember(args.teamId, args.memberId);
    }
    return recordOk(`Team member ${args.memberId} removed.`, { deletedId: args.memberId }, 'removed', {
      type: 'teamMember',
      name: personName(member),
    });
  }
);

add(
  'team_member_status',
  'List members with their current activity status (running/idle).',
  {
    teamId: STR,
    projectId: STR,
    organizationId: STR,
    status: describe('all | active | inactive | running | idle'),
    limit: NUM,
    page: NUM,
  },
  [],
  READ_ANNOT,
  async (client, args) => {
    const page = await client.teams.getMemberStatus(compact(args));
    return jsonOk({ items: page.items, totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} members.`);
  }
);

// ============================================================================
// Project Members
// ============================================================================
add(
  'project_member_list',
  'List members of a project.',
  {
    projectId: STR,
    status: STR,
    withoutMe: BOOL,
    withDeleted: BOOL,
    search: STR,
    limit: NUM,
    page: NUM,
  },
  ['projectId'],
  READ_ANNOT,
  async (client, args) => {
    const { projectId, ...rest } = args;
    const page = await client.projects.listMembers(projectId, { projectId, ...compact(rest) });
    return jsonOk({ items: page.items, totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} project members.`);
  }
);

add(
  'project_member_get',
  'Get a single project member.',
  { projectId: STR, memberId: STR },
  ['projectId', 'memberId'],
  READ_ANNOT,
  async (client, args) => jsonOk(await client.projects.getMember(args.projectId, args.memberId))
);

add(
  'project_member_add',
  'Add a member to a project. Supply either email or userId.',
  {
    projectId: STR,
    email: STR,
    userId: STR,
    role: describe('Permission role (owner, manager, member)'),
  },
  ['projectId'],
  INVITE_ANNOT,
  async (client, args) => {
    const { projectId, role, ...data } = args;
    if (!data.email && !data.userId) {
      // A tool error, not a protocol error, so the model can correct the call (SEP-1303)
      return { content: [{ type: 'text', text: 'Either email or userId must be provided.' }], isError: true };
    }
    const m = await client.projects.addMember(projectId, {
      ...data,
      permission: role ? { role } : undefined,
    });
    return recordOk(`Project member ${m.email} added.`, { id: m.id, email: m.email }, 'added', {
      type: 'projectMember',
      name: personName(m as any),
    });
  }
);

add(
  'project_member_update',
  "Update a project member's role.",
  { projectId: STR, memberId: STR, role: STR },
  ['projectId', 'memberId', 'role'],
  UPDATE_ANNOT,
  async (client, args) => {
    const m = await client.projects.updateMember(args.projectId, args.memberId, {
      permission: { role: args.role },
    });
    return recordOk(`Project member ${m.id} updated.`, { id: m.id, email: m.email }, 'updated', {
      type: 'projectMember',
      name: personName(m as any),
    });
  }
);

add(
  'project_member_remove',
  'Remove a member from a project.',
  { projectId: STR, memberId: STR },
  ['projectId', 'memberId'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const member: any = await before(() => client.projects.getMember(args.projectId, args.memberId));
    await client.projects.removeMember(args.projectId, args.memberId);
    return recordOk(`Project member ${args.memberId} removed.`, { deletedId: args.memberId }, 'removed', {
      type: 'projectMember',
      name: personName(member),
    });
  }
);

// ============================================================================
// Todos
// ============================================================================
const TODO_STATUS_OPEN = 0;
const TODO_STATUS_CLOSED = 1;

add(
  'todo_list',
  'List todos. Filter by project, status (open/closed), assigned user.',
  {
    projectId: STR,
    status: describe("'open' or 'closed'"),
    assignedUsers: STR,
    search: STR,
    limit: NUM,
    page: NUM,
  },
  [],
  READ_ANNOT,
  async (client, args) => {
    const page = await client.todos.search(compact(args));
    return jsonOk({ items: page.items, totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} todos.`);
  }
);

add(
  'todo_get',
  'Get a single todo.',
  { id: STR },
  ['id'],
  READ_ANNOT,
  async (client, args) => jsonOk(await client.todos.get(args.id))
);

add(
  'todo_create',
  'Create a new todo.',
  {
    name: STR,
    projectId: STR,
    description: STR,
    dueDate: describe('Due date (YYYY-MM-DD)'),
    assignedUsers: STR,
    estimatedHours: NUM,
    estimatedMinutes: NUM,
  },
  ['name', 'projectId'],
  WRITE_ANNOT,
  async (client, args) => {
    const t = await client.todos.create(args);
    return recordOk(`Todo "${t.name}" created (ID: ${t.id}).`, { id: t.id, name: t.name }, 'created', {
      type: 'todo',
      name: t.name,
      context: [(t as any).project?.title].filter(Boolean) as string[],
      color: hexColor((t as any).project?.color),
      date: (t as any).dueDate,
    });
  }
);

add(
  'todo_update',
  "Update a todo. Pass status as 'open', 'closed', or a raw number.",
  {
    id: STR,
    name: STR,
    description: STR,
    status: STR,
    dueDate: STR,
    assignedUsers: STR,
    estimatedHours: NUM,
    estimatedMinutes: NUM,
  },
  ['id'],
  UPDATE_ANNOT,
  async (client, args) => {
    const { id, status, ...rest } = args;
    const data: Record<string, unknown> = { ...compact(rest) };
    if (status === 'open') data.status = TODO_STATUS_OPEN;
    else if (status === 'closed') data.status = TODO_STATUS_CLOSED;
    else if (status !== undefined) {
      const n = typeof status === 'number' ? status : parseInt(status, 10);
      if (!isNaN(n)) data.status = n;
    }
    const t = await client.todos.update(id, data);
    return recordOk(`Todo ${t.id} updated.`, { id: t.id, name: t.name, status: t.status }, 'updated', {
      type: 'todo',
      name: t.name,
      context: [(t as any).project?.title].filter(Boolean) as string[],
      color: hexColor((t as any).project?.color),
      date: (t as any).dueDate,
    });
  }
);

add(
  'todo_close',
  'Close (complete) a todo.',
  { id: STR },
  ['id'],
  WRITE_ANNOT,
  async (client, args) => {
    const t = await client.todos.update(args.id, { status: TODO_STATUS_CLOSED });
    return recordOk(`Todo "${t.name}" closed.`, { id: t.id, status: t.status }, 'completed', {
      type: 'todo',
      name: t.name,
      context: [(t as any).project?.title].filter(Boolean) as string[],
      color: hexColor((t as any).project?.color),
      date: (t as any).dueDate,
    });
  }
);

add(
  'todo_reopen',
  'Reopen a closed todo.',
  { id: STR },
  ['id'],
  WRITE_ANNOT,
  async (client, args) => {
    const t = await client.todos.update(args.id, { status: TODO_STATUS_OPEN });
    return recordOk(`Todo "${t.name}" reopened.`, { id: t.id, status: t.status }, 'reopened', {
      type: 'todo',
      name: t.name,
      context: [(t as any).project?.title].filter(Boolean) as string[],
      color: hexColor((t as any).project?.color),
      date: (t as any).dueDate,
    });
  }
);

add(
  'todo_delete',
  'Delete a todo.',
  { id: STR },
  ['id'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const t: any = await before(() => client.todos.get(args.id));
    await client.todos.delete(args.id);
    return recordOk(`Todo ${args.id} deleted.`, { deletedId: args.id }, 'deleted', {
      type: 'todo',
      name: t?.name,
      context: [t?.project?.title].filter(Boolean),
      color: hexColor(t?.project?.color),
    });
  }
);

// ============================================================================
// Rates
// ============================================================================
add(
  'rate_list',
  'List rates.',
  {
    teamId: STR,
    projectId: STR,
    status: describe('all | active | inactive'),
    search: STR,
    limit: NUM,
    page: NUM,
  },
  [],
  READ_ANNOT,
  async (client, args) => {
    const page = await client.rates.search(compact(args));
    return jsonOk({ items: page.items, totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} rates.`);
  }
);

add(
  'rate_get',
  'Get a single rate.',
  { id: STR },
  ['id'],
  READ_ANNOT,
  async (client, args) => jsonOk(await client.rates.get(args.id))
);

add(
  'rate_create',
  'Create a new rate.',
  {
    title: STR,
    factor: describe('Rate factor (decimal string)'),
    extra: STR,
    enabled: BOOL,
    archived: BOOL,
    teamId: STR,
  },
  ['title', 'factor'],
  WRITE_ANNOT,
  async (client, args) => {
    const r = await client.rates.create(args);
    return recordOk(`Rate "${r.title}" created (ID: ${r.id}).`, { id: r.id, title: r.title }, 'created', {
      type: 'rate',
      name: r.title,
      context: r.factor !== undefined && r.factor !== null ? [`× ${r.factor}`] : [],
    });
  }
);

add(
  'rate_update',
  'Update a rate.',
  { id: STR, title: STR, factor: STR, extra: STR, enabled: BOOL, archived: BOOL },
  ['id'],
  UPDATE_ANNOT,
  async (client, args) => {
    const { id, ...data } = args;
    const r = await client.rates.update(id, compact(data));
    return recordOk(`Rate ${r.id} updated.`, { id: r.id, title: r.title }, 'updated', {
      type: 'rate',
      name: r.title,
      context: r.factor !== undefined && r.factor !== null ? [`× ${r.factor}`] : [],
    });
  }
);

add(
  'rate_delete',
  'Delete a rate.',
  { id: STR },
  ['id'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const rate: any = await before(() => client.rates.get(args.id));
    await client.rates.delete(args.id);
    return recordOk(`Rate ${args.id} deleted.`, { deletedId: args.id }, 'deleted', { type: 'rate', name: rate?.title });
  }
);

// ============================================================================
// Tags (full CRUD; previous MCP only had timer-context note/expense add)
// ============================================================================
add(
  'tag_list',
  'List tags. Filter by team/project and active/inactive status. (Tags do not support free-text search at the API level.)',
  {
    teamId: STR,
    projectId: STR,
    status: { type: 'string', enum: ['all', 'active', 'inactive'], description: 'Active/inactive filter' },
    sort: { type: 'string', enum: ['alpha', 'status', 'created'], description: 'Sort field' },
    order: { type: 'string', enum: ['asc', 'desc'], description: 'Sort order' },
    limit: NUM,
    page: NUM,
  },
  [],
  READ_ANNOT,
  async (client, args) => {
    const page = await client.tags.list(compact(args));
    return jsonOk({ items: page.items, totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} tags.`);
  }
);

add(
  'tag_get',
  'Get a single tag.',
  { id: STR },
  ['id'],
  READ_ANNOT,
  async (client, args) => jsonOk(await client.tags.get(args.id))
);

add(
  'tag_create',
  'Create a new tag.',
  { name: STR, color: NUM, teamId: STR, archived: BOOL },
  ['name'],
  WRITE_ANNOT,
  async (client, args) => {
    const t = await client.tags.create(args);
    return recordOk(`Tag "${t.name}" created (ID: ${t.id}).`, { id: t.id, name: t.name }, 'created', {
      type: 'tag',
      name: t.name,
      color: hexColor(t.color),
    });
  }
);

add(
  'tag_update',
  'Update a tag.',
  { id: STR, name: STR, color: NUM, archived: BOOL },
  ['id'],
  UPDATE_ANNOT,
  async (client, args) => {
    const { id, ...data } = args;
    const t = await client.tags.update(id, compact(data));
    return recordOk(`Tag ${t.id} updated.`, { id: t.id, name: t.name }, 'updated', {
      type: 'tag',
      name: t.name,
      color: hexColor(t.color),
    });
  }
);

add(
  'tag_delete',
  'Delete a tag.',
  { id: STR },
  ['id'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const tag: any = await before(() => client.tags.get(args.id));
    await client.tags.delete(args.id);
    return recordOk(`Tag ${args.id} deleted.`, { deletedId: args.id }, 'deleted', {
      type: 'tag',
      name: tag?.name,
      color: hexColor(tag?.color),
    });
  }
);

// ============================================================================
// Notes — full CRUD (task_add_note covers the timer case already)
// ============================================================================
add(
  'note_list',
  'List notes (across tasks). Filter by task, document, organization, or date range.',
  {
    taskId: STR,
    documentId: STR,
    organizationId: STR,
    startDate: STR,
    endDate: STR,
    search: STR,
    limit: NUM,
    page: NUM,
  },
  [],
  READ_ANNOT,
  async (client, args) => {
    const page = await client.notes.search(compact(args));
    return jsonOk({ items: page.items, totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} notes.`);
  }
);

add(
  'note_get',
  'Get a single note.',
  { id: STR },
  ['id'],
  READ_ANNOT,
  async (client, args) => jsonOk(await client.notes.get(args.id))
);

add(
  'note_create',
  'Create a note attached to a task (without using the active timer).',
  {
    taskId: STR,
    text: STR,
    dateTime: describe('ISO date/time'),
    uri: STR,
    driveId: STR,
  },
  ['taskId', 'text', 'dateTime'],
  WRITE_ANNOT,
  async (client, args) => {
    const n = await client.notes.create(args);
    return recordOk(`Note created (ID: ${n.id}).`, { id: n.id }, 'added', {
      type: 'note',
      context: entryContext(n),
      date: n.dateTime,
      text: n.text,
    });
  }
);

add(
  'note_update',
  'Update a note.',
  { id: STR, text: STR, dateTime: STR, uri: STR, driveId: STR },
  ['id'],
  UPDATE_ANNOT,
  async (client, args) => {
    const { id, ...data } = args;
    const n = await client.notes.update(id, compact(data));
    return recordOk(`Note ${n.id} updated.`, { id: n.id }, 'updated', {
      type: 'note',
      context: entryContext(n),
      date: n.dateTime,
      text: n.text,
    });
  }
);

add(
  'note_delete',
  'Delete a note.',
  { id: STR },
  ['id'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const note: any = await before(() => client.notes.get(args.id));
    await client.notes.delete(args.id);
    return recordOk(`Note ${args.id} deleted.`, { deletedId: args.id }, 'deleted', {
      type: 'note',
      context: entryContext(note),
      text: note?.text,
    });
  }
);

// ============================================================================
// Expenses — full CRUD + refund toggle
// ============================================================================
add(
  'expense_list',
  'List expenses.',
  {
    taskId: STR,
    documentId: STR,
    organizationId: STR,
    projectIds: ARR_STR,
    startDate: STR,
    endDate: STR,
    filter: STR,
    search: STR,
    limit: NUM,
    page: NUM,
  },
  [],
  READ_ANNOT,
  async (client, args) => {
    const page = await client.expenses.search(compact(args));
    return jsonOk({ items: page.items, totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} expenses.`);
  }
);

add(
  'expense_get',
  'Get a single expense.',
  { id: STR },
  ['id'],
  READ_ANNOT,
  async (client, args) => jsonOk(await client.expenses.get(args.id))
);

add(
  'expense_create',
  'Create an expense attached to a task (without using the active timer).',
  {
    taskId: STR,
    dateTime: describe('ISO date/time'),
    amount: describe('Amount (decimal string)'),
    description: STR,
    refunded: BOOL,
    fileName: STR,
    fileUri: STR,
  },
  ['taskId', 'dateTime'],
  WRITE_ANNOT,
  async (client, args) => {
    const e = await client.expenses.create(args);
    return recordOk(`Expense created (ID: ${e.id}).`, { id: e.id }, 'added', {
      type: 'expense',
      name: e.description,
      context: entryContext(e),
      amount: e.amount === undefined || e.amount === null ? undefined : Number(e.amount),
      date: e.dateTime,
    });
  }
);

add(
  'expense_update',
  'Update an expense.',
  {
    id: STR,
    dateTime: STR,
    amount: STR,
    description: STR,
    refunded: BOOL,
    fileName: STR,
    fileUri: STR,
  },
  ['id'],
  UPDATE_ANNOT,
  async (client, args) => {
    const { id, ...data } = args;
    const e = await client.expenses.update(id, compact(data));
    return recordOk(`Expense ${e.id} updated.`, { id: e.id }, 'updated', {
      type: 'expense',
      name: e.description,
      context: entryContext(e),
      amount: e.amount === undefined || e.amount === null ? undefined : Number(e.amount),
      date: e.dateTime,
    });
  }
);

add(
  'expense_delete',
  'Delete an expense.',
  { id: STR },
  ['id'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const e: any = await before(() => client.expenses.get(args.id));
    await client.expenses.delete(args.id);
    return recordOk(`Expense ${args.id} deleted.`, { deletedId: args.id }, 'deleted', {
      type: 'expense',
      name: e?.description,
      context: entryContext(e),
      amount: e?.amount === undefined || e?.amount === null ? undefined : Number(e.amount),
    });
  }
);

add(
  'expense_set_refunded',
  'Set whether an expense has been refunded (reimbursed) to the user. This only changes the status flag on the expense in Timesheet; it does not send or request any payment.',
  { id: STR, refunded: BOOL },
  ['id', 'refunded'],
  WRITE_ANNOT,
  async (client, args) => {
    const e = await client.expenses.updateStatus({ id: args.id, refunded: args.refunded });
    return recordOk(`Expense ${e.id} refunded=${args.refunded}.`, { id: e.id, refunded: args.refunded }, args.refunded ? 'refunded' : 'unrefunded', {
      type: 'expense',
      name: e.description,
      context: entryContext(e),
      amount: e.amount === undefined || e.amount === null ? undefined : Number(e.amount),
      date: e.dateTime,
    });
  },
  { title: 'Set Expense Refunded Status', idempotent: true }
);

add(
  'expense_file_url',
  'Get a signed download URL for the expense attachment.',
  { id: STR },
  ['id'],
  READ_ANNOT,
  async (client, args) => {
    const result = await client.expenses.getFileUrl(args.id);
    return jsonOk(result);
  }
);

add(
  'note_file_url',
  'Get a signed download URL for the note attachment.',
  { id: STR },
  ['id'],
  READ_ANNOT,
  async (client, args) => {
    const result = await client.notes.getFileUrl(args.id);
    return jsonOk(result);
  }
);

// ============================================================================
// Pauses — full CRUD (task_add_pause covers the timer case)
// ============================================================================
add(
  'pause_list',
  'List pauses/breaks. Automatic breaks are not in the list: they are deducted by the organization\'s break rules and have no start or end. Logging the break that was really taken shortens or replaces the automatic one.',
  { taskId: STR, search: STR, limit: NUM, page: NUM },
  [],
  READ_ANNOT,
  async (client, args) => {
    const page = await client.pauses.search(compact(args));
    return jsonOk({ items: page.items, totalCount: page.params?.count ?? page.items.length }, `Found ${page.items.length} pauses.`);
  }
);

add(
  'pause_get',
  'Get a single pause.',
  { id: STR },
  ['id'],
  READ_ANNOT,
  async (client, args) => jsonOk(await client.pauses.get(args.id))
);

add(
  'pause_create',
  'Create a pause attached to a task.',
  {
    taskId: STR,
    startDateTime: STR,
    endDateTime: STR,
    description: STR,
  },
  ['taskId', 'startDateTime', 'endDateTime'],
  WRITE_ANNOT,
  async (client, args) => {
    const p = await client.pauses.create(args);
    return recordOk(`Pause created (ID: ${p.id}).`, { id: p.id }, 'added', {
      type: 'pause',
      name: p.description,
      context: entryContext(p),
      durationSeconds: pauseSeconds(p),
      date: p.startDateTime,
    });
  }
);

add(
  'pause_update',
  'Update a pause.',
  { id: STR, startDateTime: STR, endDateTime: STR, description: STR },
  ['id'],
  UPDATE_ANNOT,
  async (client, args) => {
    const { id, ...data } = args;
    const p = await client.pauses.update(id, compact(data));
    return recordOk(`Pause ${p.id} updated.`, { id: p.id }, 'updated', {
      type: 'pause',
      name: p.description,
      context: entryContext(p),
      durationSeconds: pauseSeconds(p),
      date: p.startDateTime,
    });
  }
);

add(
  'pause_delete',
  'Delete a pause.',
  { id: STR },
  ['id'],
  DESTRUCT_ANNOT,
  async (client, args) => {
    const p: any = await before(() => client.pauses.get(args.id));
    await client.pauses.delete(args.id);
    return recordOk(`Pause ${args.id} deleted.`, { deletedId: args.id }, 'deleted', {
      type: 'pause',
      name: p?.description,
      context: entryContext(p),
      durationSeconds: p ? pauseSeconds(p) : undefined,
    });
  }
);

// ============================================================================
// Profile + Settings writes (mirror existing reads via auth_configure flow)
// ============================================================================
add(
  'profile_get',
  "Get the current user's profile.",
  {},
  [],
  READ_ANNOT,
  async (client) => jsonOk(await client.profile.getProfile())
);

add(
  'profile_update',
  "Update the current user's profile.",
  { email: STR, firstname: STR, lastname: STR, imageUrl: STR, newsletter: BOOL },
  [],
  UPDATE_ANNOT,
  async (client, args) => {
    const p = await client.profile.updateProfile(compact(args));
    return recordOk('Profile updated.', { email: p.email }, 'updated', {
      type: 'profile',
      name: personName(p as any),
      changes: changedFields(args),
    });
  }
);

add(
  'settings_get',
  "Get the current user's settings.",
  {},
  [],
  READ_ANNOT,
  async (client) => jsonOk(await client.settings.get())
);

add(
  'settings_update',
  "Update the current user's settings.",
  {
    theme: { type: 'string', enum: ['light', 'dark', 'system'], description: 'UI theme' },
    language: STR,
    timezone: STR,
    currency: STR,
    dateFormat: STR,
    timeFormat: STR,
    durationFormat: STR,
    firstDay: { type: 'number', description: 'First day of the week (0=Sunday, 1=Monday, ...)' },
    defaultTaskDuration: NUM,
    defaultBreakDuration: NUM,
  },
  [],
  UPDATE_ANNOT,
  async (client, args) => {
    const s = await client.settings.update(compact(args));
    return recordOk('Settings updated.', { theme: s.theme, language: s.language }, 'updated', {
      type: 'settings',
      changes: changedFields(args),
    });
  }
);

export const EXTENDED_TOOL_DEFINITIONS = tools.map((t) => t.definition);

// A Map, not an object: a tool name such as "constructor" must not resolve to an Object.prototype member
const handlerMap = new Map<string, ToolHandler>(
  tools.map((t) => [(t.definition as { name: string }).name, t.handler])
);

/**
 * Dispatch an extended tool call.
 *
 * @returns The MCP tool response, or `null` if `name` is not an extended tool
 *          (so the caller can report an unknown tool).
 */
export async function dispatchExtendedTool(
  client: TimesheetClient,
  name: string,
  args: unknown
): Promise<unknown | null> {
  const handler = handlerMap.get(name);
  if (!handler) return null;
  try {
    return await handler(client, (args ?? {}) as Record<string, unknown>);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [{ type: 'text', text: `Error executing ${name}: ${message}` }],
      isError: true,
    };
  }
}
