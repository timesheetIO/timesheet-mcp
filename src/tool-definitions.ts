/**
 * Every tool the server offers, built once per process. Descriptor _meta (widget links, invocation
 * status text) is stamped from TOOL_WIDGET_LINKS in mcp-app-helpers.
 */
import type { Tool } from '@modelcontextprotocol/server';
import { applyToolUiMeta, ENTRYPOINT_ICONS } from './mcp-app-helpers.js';
import { EXTENDED_TOOL_DEFINITIONS } from './extended-tools.js';
import { FEEDBACK_KINDS, FEEDBACK_MAX_MESSAGE } from './feedback.js';

/**
 * What every timer tool returns (formatCompleteTimerData in index.ts): the timer, its running task
 * and its pause. Clients check structuredContent against this, so it describes the real shape.
 */
const TIMER_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    status: {
      type: 'string',
      enum: ['running', 'paused', 'stopped'],
      description: 'Current timer status',
    },
    duration: { type: 'number', description: 'Duration of the running task in seconds' },
    hours: { type: 'number', description: 'Hours component of duration' },
    minutes: { type: 'number', description: 'Minutes component of duration' },
    task: {
      type: 'object',
      description: 'The running task, with its project. Absent when no timer runs.',
    },
    pause: {
      type: 'object',
      description: 'The current break, while the timer is paused',
    },
  },
  required: ['status'],
} as const;

/**
 * The settings an export and an export template share (ExportParams and the template requests of
 * the Reports API), worded once so that every export and template tool takes all of them: a tool
 * that dropped one made a different export than asked for. `mode` says what a left-out setting
 * means: the default for an export or a new template, the stored value for a template update.
 */
function exportSettingProperties(mode: 'export' | 'template' | 'update') {
  const update = mode === 'update';
  const otherwise = (fallback: string) => (update ? 'Leave it out to keep the current setting.' : fallback);
  const idFilter = (entries: string, all: string) => ({
    type: 'array',
    items: { type: 'string' },
    description: `Only ${entries}. ${update ? 'Leave it out to keep the current filter; an empty array removes it.' : `Leave it out for ${all}.`}`,
  });
  const pdfs = mode === 'export' ? 'a PDF export' : "the template's PDF exports";
  return {
    format: {
      type: 'string',
      enum: ['xlsx', 'xlsx1904', 'csv', 'pdf'],
      description: `File format: xlsx (Excel), xlsx1904 (Excel with the 1904 date system), csv or pdf. ${otherwise('Leave it out for xlsx.')}`,
    },
    teamIds: idFilter('entries of these teams (IDs from team_list)', 'all teams'),
    projectIds: idFilter('entries of these projects (IDs from project_list)', 'all projects'),
    userIds: idFilter('entries of these members (user IDs)', 'all members'),
    tagIds: idFilter('entries with these tags (IDs from tag_list)', 'all entries'),
    type: {
      type: 'string',
      enum: ['all', 'task', 'mileage', 'call'],
      description: `Entry type: all, task (time entries), mileage or call. ${otherwise('Leave it out for all.')}`,
    },
    filter: {
      type: 'string',
      enum: ['all', 'billable', 'notBillable', 'paid', 'unpaid', 'billed', 'outstanding'],
      description: `Billing status: all, billable, notBillable, paid, unpaid (billable, not paid), billed or outstanding (billed, not paid). ${otherwise('Leave it out for all.')}`,
    },
    splitTask: {
      type: 'boolean',
      description: `Split each entry at its breaks: one row per stretch of work, without the break columns. ${otherwise('Off when left out.')}`,
    },
    summarize: {
      type: 'boolean',
      description: `Add a totals row at the end; the entries are still listed. ${otherwise('Off when left out.')}`,
    },
    filename: {
      type: 'string',
      description: mode === 'export'
        ? 'File name without extension; the export adds the date and time. Leave it out for "timesheet".'
        : `File name of the template's exports, up to 50 characters, without extension. ${update ? 'Leave it out to keep it, or pass an empty string for "timesheet".' : 'Leave it out for "timesheet".'}`,
    },
    title: {
      type: 'string',
      description: `Heading printed at the top of ${pdfs}, such as "Hours report, Jane Smith"${mode === 'export' ? '' : ', up to 255 characters'}. ${update ? "Leave it out to keep the current one, or pass an empty string to go back to the report's name." : "Leave it out for the report's name."} Only used when format is pdf: Excel and CSV exports have no title row.`,
    },
    exportedFields: {
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
      description: `Columns, in order, as field IDs from export_fields, with the field scope that export_report_types names for the report type. ${update ? 'Leave it out to keep the current columns.' : "Leave it out for the report's default columns."} Only for report types that take columns.`,
    },
  };
}

/**
 * The Claude directory lists a tool by annotations.title, which the tools below only give at the
 * top level: copy it into the annotations. The extended tools set both already.
 */
function withAnnotationTitles<T extends Record<string, unknown>>(tools: T[]): T[] {
  return tools.map((tool) => {
    const annotations = tool.annotations as Record<string, unknown> | undefined;
    return typeof tool.title === 'string' && !annotations?.title
      ? ({ ...tool, annotations: { ...annotations, title: tool.title } } as T)
      : tool;
  });
}

/**
 * The project of timer_start and task_create, by name or by ID. The name is the usual way: the
 * server finds the project (project-resolver.ts), so the model makes one call instead of a lookup
 * and the action.
 */
const PROJECT_REFERENCE_PROPERTIES = {
  project: {
    type: 'string',
    description: 'The project\'s name as the request gives it, such as "Website redesign". A timer or an entry is named after its project: in a request for "the Acme timer", the project is "Acme". Upper and lower case, spaces and hyphens don\'t have to match. Leave it out when the request names no project. Use this or projectId.',
  },
  projectId: {
    type: 'string',
    description: 'The project\'s ID, when an earlier result already gave it. Use this or project.',
  },
} as const;

type ToolEntry = { name: string; _meta?: Record<string, unknown> } & Record<string, unknown>;

const CORE_TOOLS = [
  // Timer Management Tools
  {
    name: 'timer_start',
    title: 'Start Timer',
    description: 'Use this when the user wants to start tracking time on a project. Takes the project by its name (`project`) or by its ID (`projectId`), so it needs no project_list or timer_status call first: if the name matches no project or several, or a timer is already running, nothing is started and the result says why. The timer starts now unless `startDateTime` gives an earlier time.',
    inputSchema: {
      type: 'object',
      properties: {
        ...PROJECT_REFERENCE_PROPERTIES,
        startDateTime: {
          type: 'string',
          format: 'date-time',
          description: 'Optional start time in ISO 8601 format (e.g., "2025-10-08T10:30:00Z"). If not provided, uses current time.',
        },
        description: {
          type: 'string',
          description: 'What the work is, such as "Answering tickets", when the request says so next to the project. Saved as the description of the entry. Never the name of the timer or the project. Leave it out when it is not known.',
        },
      },
    },
    outputSchema: TIMER_OUTPUT_SCHEMA,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'timer_stop',
    title: 'Stop Timer',
    description: 'Use this when the user wants to stop the running timer and save the time entry. It needs no timer_status call first: if no timer is running, the result says so. The timer stops now unless `endDateTime` gives another time.',
    inputSchema: {
      type: 'object',
      properties: {
        endDateTime: {
          type: 'string',
          format: 'date-time',
          description: 'Optional end time in ISO 8601 format (e.g., "2025-10-08T18:00:00Z"). If not provided, uses current time.',
        },
        description: {
          type: 'string',
          description: 'What the user worked on, saved as the description of the entry. Leave it out to keep the description the timer has.',
        },
      },
    },
    outputSchema: TIMER_OUTPUT_SCHEMA,
    // Destructive: it ends the running entry for good (no tool restarts it) and may overwrite its description.
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'timer_pause',
    title: 'Pause Timer',
    description: 'Use this when the user wants to pause the timer to take a break. This temporarily stops time tracking while keeping the task active.',
    inputSchema: {
      type: 'object',
      properties: {
        startDateTime: {
          type: 'string',
          format: 'date-time',
          description: 'Optional pause start time in ISO 8601 format (e.g., "2025-10-08T12:00:00Z"). If not provided, uses current time.',
        },
      },
    },
    outputSchema: TIMER_OUTPUT_SCHEMA,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'timer_resume',
    title: 'Resume Timer',
    description: 'Use this when the user wants to resume time tracking after a break or pause. This restarts the timer from its paused state.',
    inputSchema: {
      type: 'object',
      properties: {
        endDateTime: {
          type: 'string',
          format: 'date-time',
          description: 'Optional pause end time in ISO 8601 format (e.g., "2025-10-08T13:00:00Z"). If not provided, uses current time.',
        },
      },
    },
    outputSchema: TIMER_OUTPUT_SCHEMA,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'timer_status',
    title: 'Get Timer Status',
    description: 'Returns the timer\'s state to you: running, paused or stopped, with the project, the start time and the entry\'s ID. It shows nothing to the user: use it when another step needs the state. show_timer is the tool that shows the user their timer. timer_start, timer_stop, timer_pause and timer_resume report the state themselves, so they need no timer_status call first.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    outputSchema: TIMER_OUTPUT_SCHEMA,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'timer_update',
    title: 'Update Timer Task',
    description: 'Use this when the user wants to modify details of the currently running timer task, such as description, location, billability, or mood rating.',
    inputSchema: {
      type: 'object',
      properties: {
        description: {
          type: 'string',
          description: 'Task description or notes about what work is being done',
        },
        location: {
          type: 'string',
          description: 'Physical location where work started (e.g., "Office", "Home", "Client site")',
        },
        locationEnd: {
          type: 'string',
          description: 'Physical location where work ended',
        },
        feeling: {
          type: 'number',
          minimum: 1,
          maximum: 5,
          description: 'Mood or satisfaction rating from 1 (poor) to 5 (excellent)',
        },
        billable: {
          type: 'boolean',
          description: 'Whether this time should be billed to the client',
        },
        startDateTime: {
          type: 'string',
          format: 'date-time',
          description: 'New start time of the running task in ISO 8601 with offset (e.g., "2026-09-24T09:15:00+02:00")',
        },
        typeId: {
          type: 'number',
          description: 'Entry type: 0 for work time, 1 for a trip (mileage), 2 for a call',
        },
        distance: {
          type: 'number',
          description: 'Distance travelled, for a trip entry',
        },
        phoneNumber: {
          type: 'string',
          description: 'Phone number, for a call entry',
        },
      },
    },
    outputSchema: TIMER_OUTPUT_SCHEMA,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false,
    },
  },
  // The live timer the user opens beside a conversation or from ChatGPT's sidebar (entrypoints in
  // TOOL_WIDGET_LINKS). Hidden from the model, which has timer_status.
  {
    name: 'timer_panel',
    title: 'Timer',
    description: 'Shows the live timer in a tab beside the conversation, where the user can start, pause, resume and stop it. The Timesheet widgets also call it to refresh the timer they show. For the assistant, timer_status reports the timer.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: {
          type: 'string',
          description: 'A time entry a widget shows as running. When the timer no longer runs it, the result also reports how the entry was saved.',
        },
      },
    },
    outputSchema: TIMER_OUTPUT_SCHEMA,
    icons: ENTRYPOINT_ICONS,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'timer_sidebar',
    title: 'Timesheet IO',
    description: 'Shows the live timer from the sidebar, where the user can start, pause, resume and stop it. For the assistant, timer_status reports the timer.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    outputSchema: TIMER_OUTPUT_SCHEMA,
    icons: ENTRYPOINT_ICONS,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },

  // Task Item Management
  {
    name: 'task_add_note',
    title: 'Add Note to Task',
    description: 'Use this when the user wants to add a text note or comment to the currently running task for future reference or documentation.',
    inputSchema: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'The note content or comment to attach to the task',
          minLength: 1,
        },
        dateTime: {
          type: 'string',
          format: 'date-time',
          description: 'Optional timestamp for the note in ISO 8601 format. If not provided, uses current time.',
        },
      },
      required: ['text'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: {
          type: 'boolean',
          description: 'Whether the note was added successfully',
        },
        noteText: {
          type: 'string',
          description: 'The note text that was added',
        },
      },
      required: ['success'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'task_add_expense',
    title: 'Add Expense to Task',
    description: 'Use this when the user wants to record an expense or cost associated with the currently running task, such as travel, materials, or client entertainment.',
    inputSchema: {
      type: 'object',
      properties: {
        description: {
          type: 'string',
          description: 'Description of what the expense was for (e.g., "Taxi to client site", "Lunch meeting", "Materials")',
          minLength: 1,
        },
        amount: {
          type: 'string',
          description: 'Expense amount as a decimal string in the user\'s default currency (e.g. "12.50"). The API stores amounts as BigDecimal strings.',
        },
        dateTime: {
          type: 'string',
          format: 'date-time',
          description: 'Optional timestamp for when the expense occurred in ISO 8601 format. If not provided, uses current time.',
        },
        refunded: {
          type: 'boolean',
          description: 'Whether the expense has already been refunded (paid back to the user)',
        },
      },
      required: ['description', 'amount'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: {
          type: 'boolean',
          description: 'Whether the expense was added successfully',
        },
        expenseDescription: {
          type: 'string',
          description: 'The expense description',
        },
        amount: {
          type: 'string',
          description: 'The expense amount recorded (decimal string)',
        },
      },
      required: ['success'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'task_add_pause',
    title: 'Add Manual Pause to Task',
    description: 'Use this when the user wants to manually record a past break or pause period that was not tracked in real-time.',
    inputSchema: {
      type: 'object',
      properties: {
        description: {
          type: 'string',
          description: 'Reason for the pause (e.g., "Lunch break", "Meeting", "Coffee break")',
        },
        startDateTime: {
          type: 'string',
          format: 'date-time',
          description: 'When the pause started in ISO 8601 format',
        },
        endDateTime: {
          type: 'string',
          format: 'date-time',
          description: 'When the pause ended in ISO 8601 format',
        },
      },
      required: ['startDateTime', 'endDateTime'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: {
          type: 'boolean',
          description: 'Whether the pause was added successfully',
        },
        duration: {
          type: 'number',
          description: 'Duration of the pause in seconds',
        },
      },
      required: ['success'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
  },

  // Team Management
  {
    name: 'team_list',
    title: 'List Teams',
    description: 'Use this when the user wants to view or search for teams. IMPORTANT: Use this tool to find team IDs by searching team names, which can then be used to filter projects. Supports text search and pagination.',
    inputSchema: {
      type: 'object',
      properties: {
        search: {
          type: 'string',
          description: 'Search query to filter teams by name (partial match supported)',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of teams to return. Defaults to 20 if not specified.',
        },
        page: {
          type: 'number',
          description: 'Page number for pagination (1-based). Use with limit to fetch subsequent pages.',
        },
        organizationId: {
          type: 'string',
          description: 'Filter teams by organization ID',
        },
        sort: {
          type: 'string',
          enum: ['alpha', 'permission', 'created'],
          description: 'Sort field: alpha=alphabetical by name, permission=by user permission level, created=by creation date',
        },
        order: {
          type: 'string',
          enum: ['asc', 'desc'],
          description: 'Sort order (ascending or descending)',
        },
        teamIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Only these teams',
        },
        managed: {
          type: 'boolean',
          description: 'Only the teams the user manages (team manager or owner)',
        },
        manageable: {
          type: 'boolean',
          description: 'The teams the user may create projects, tags and rates in: the ones they manage plus every team of the organizations they administer',
        },
        memberUserId: {
          type: 'string',
          description: 'Only the teams this user is an active member of',
        },
        includeFormer: {
          type: 'boolean',
          description: 'Also list the teams the user left that still hold their own time entries, after the current ones. They are read-only for the user.',
        },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        teams: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Team ID' },
              name: { type: 'string', description: 'Team name' },
              description: { type: 'string', description: 'Team description' },
              organizationId: { type: 'string', description: 'Organization ID' },
              color: { type: 'number', description: 'Team color code' },
            },
          },
          description: 'List of teams matching the criteria',
        },
        totalCount: {
          type: 'number',
          description: 'Total number of teams returned',
        },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },

  // Project Management
  {
    name: 'project_list',
    title: 'List Projects',
    description: 'Returns the user\'s projects to you, with their IDs. It shows nothing to the user: use it to find a project\'s ID or to answer a question about projects. show_projects is the tool that shows the user their projects. Returns one page at a time: set limit to the number of projects wanted and page through the rest instead of loading all of them. Supports filtering by team, status, date ranges, and text search.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Maximum number of projects to return, such as 5 for five projects. Defaults to 20.',
        },
        page: {
          type: 'number',
          description: 'Page number for pagination (1-based). Use with limit to fetch subsequent pages.',
        },
        teamId: {
          type: 'string',
          description: 'Optional team ID to filter projects belonging to a specific team',
        },
        teamIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional array of team IDs to filter projects belonging to multiple teams',
        },
        projectIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional array of project IDs to filter specific projects',
        },
        search: {
          type: 'string',
          description: 'Optional search query to filter projects by title (partial match supported)',
        },
        status: {
          type: 'string',
          enum: ['all', 'active', 'inactive'],
          description: 'Filter by project status. "active" = non-archived, "inactive" = archived, "all" = both. Defaults to "all" if not specified.',
        },
        sort: {
          type: 'string',
          enum: ['alpha', 'alphaNum', 'client', 'duration', 'created', 'status'],
          description: 'Sort field for projects: alpha=alphabetical, alphaNum=alphanumeric, client=by client name, duration=total time tracked, created=creation date, status=active/inactive',
        },
        order: {
          type: 'string',
          enum: ['asc', 'desc'],
          description: 'Sort order (ascending or descending)',
        },
        taskStartDate: {
          type: 'string',
          description: 'Filter projects with tasks starting on or after this date (ISO 8601 format: YYYY-MM-DD)',
        },
        taskEndDate: {
          type: 'string',
          description: 'Filter projects with tasks ending on or before this date (ISO 8601 format: YYYY-MM-DD)',
        },
        taskRateId: {
          type: 'string',
          description: 'Filter projects containing tasks with this specific rate ID',
        },
        taskType: {
          type: 'string',
          description: 'Filter projects containing tasks of a specific type',
        },
        taskFilter: {
          type: 'string',
          description: 'Additional task-level filter for projects',
        },
        taskUserIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Filter projects containing tasks assigned to these user IDs',
        },
        includeFormer: {
          type: 'boolean',
          description: 'Also list the projects the user has own time entries on but left (the project, its team or organization). They are read-only for the user; leave this off when picking a project for new time.',
        },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        projects: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Project ID' },
              title: { type: 'string', description: 'Project name' },
              description: { type: 'string', description: 'Project description' },
              archived: { type: 'boolean', description: 'Whether project is archived' },
              color: { type: 'number', description: 'Project color code' },
            },
          },
          description: 'List of projects matching the criteria',
        },
        totalCount: {
          type: 'number',
          description: 'Total number of projects returned',
        },
      },
      required: ['projects'],
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'project_create',
    title: 'Create Project',
    description: 'Use this when the user wants to create a new project to organize their time tracking.',
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'The project name or title',
          minLength: 1,
        },
        description: {
          type: 'string',
          description: 'Optional description providing more details about the project',
        },
        color: {
          type: 'number',
          description: 'Optional color code for visual identification (typically 0-23)',
          minimum: 0,
        },
        teamId: {
          type: 'string',
          description: 'Optional team ID if this project belongs to a team',
        },
        taskDefaultBillable: {
          type: 'boolean',
          description: 'Whether tasks in this project should be billable by default',
        },
      },
      required: ['title'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The ID of the newly created project',
        },
        title: {
          type: 'string',
          description: 'The project title',
        },
      },
      required: ['id', 'title'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'project_update',
    title: 'Update Project',
    description: 'Use this when the user wants to modify an existing project\'s details such as title, description, or archive status.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The project ID to update',
        },
        title: {
          type: 'string',
          description: 'Updated project title',
          minLength: 1,
        },
        description: {
          type: 'string',
          description: 'Updated project description',
        },
        archived: {
          type: 'boolean',
          description: 'Set to true to archive the project, false to unarchive it',
        },
      },
      required: ['id'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The updated project ID',
        },
        title: {
          type: 'string',
          description: 'The updated project title',
        },
      },
      required: ['id'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'project_delete',
    title: 'Delete Project',
    description: 'Use this when the user wants to permanently delete a project. WARNING: This is a destructive operation that cannot be undone. All associated tasks will remain but will lose their project association.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The project ID to delete permanently',
        },
      },
      required: ['id'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: {
          type: 'boolean',
          description: 'Whether the deletion was successful',
        },
        deletedId: {
          type: 'string',
          description: 'The ID of the deleted project',
        },
      },
      required: ['success'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'project_get',
    title: 'Get Project',
    description: 'Returns one project\'s details to you. It shows nothing to the user. Use it when you need a project\'s current values, such as before an update.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The project ID to retrieve',
        },
      },
      required: ['id'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Project ID',
        },
        title: {
          type: 'string',
          description: 'Project title',
        },
        description: {
          type: 'string',
          description: 'Project description',
        },
        color: {
          type: 'number',
          description: 'Project color as decimal integer',
        },
        archived: {
          type: 'boolean',
          description: 'Whether the project is archived',
        },
      },
      required: ['id', 'title'],
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },

  // Task Management
  {
    name: 'task_list',
    title: 'List Tasks',
    description: 'Returns time entries to you, with their IDs. It shows nothing to the user: use it to find the entry to change or delete, or to work with the entries yourself. show_time_entries is the tool that shows the user their time entries. Returns one page at a time: set limit to the number of entries wanted and page through the rest instead of loading all of them. Supports extensive filtering by organization, team, project, user, tags, and more. An automatic break on an entry is time the organization\'s break rules deducted because too little break was logged that day.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Maximum number of time entries to return, such as 10 for ten entries. Defaults to 20.',
        },
        page: {
          type: 'number',
          description: 'Page number for pagination (1-based). Use with limit to fetch subsequent pages.',
        },
        sort: {
          type: 'string',
          enum: ['dateTime', 'time', 'created'],
          description: 'Sort field for tasks: dateTime = by day, newest first unless order is asc, and by start time within a day; time = by start time; created = by creation date',
        },
        order: {
          type: 'string',
          enum: ['asc', 'desc'],
          description: 'Sort order (ascending or descending)',
        },
        startDate: {
          type: 'string',
          format: 'date',
          description: 'Filter tasks starting on or after this date (YYYY-MM-DD format)',
        },
        endDate: {
          type: 'string',
          format: 'date',
          description: 'Filter tasks ending on or before this date (YYYY-MM-DD format)',
        },
        organizationId: {
          type: 'string',
          description: 'Filter tasks by organization ID',
        },
        teamId: {
          type: 'string',
          description: 'Filter tasks by team ID',
        },
        teamIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Filter tasks by multiple team IDs',
        },
        projectId: {
          type: 'string',
          description: 'Filter tasks for a specific project',
        },
        projectIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Filter tasks by multiple project IDs',
        },
        todoId: {
          type: 'string',
          description: 'Filter tasks associated with a specific todo/task item',
        },
        taskIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Filter specific tasks by IDs',
        },
        rateId: {
          type: 'string',
          description: 'Filter tasks by rate/billing rate ID',
        },
        documentId: {
          type: 'string',
          description: 'Filter tasks associated with a specific document',
        },
        type: {
          type: 'string',
          enum: ['all', 'task', 'mileage', 'call'],
          description: 'Filter tasks by type: all=all types, task=regular time entries, mileage=mileage entries, call=call entries',
        },
        filter: {
          type: 'string',
          enum: ['all', 'billable', 'notBillable', 'paid', 'unpaid', 'billed', 'outstanding'],
          description: 'Filter tasks by billing/payment status: all=all tasks, billable=only billable, notBillable=non-billable, paid=payment received, unpaid=not paid, billed=invoice sent, outstanding=billed but unpaid',
        },
        excludeTaskIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Exclude specific task IDs from results',
        },
        tagIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Filter tasks by tag IDs',
        },
        userIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Filter tasks by user IDs (task owners)',
        },
        feelings: {
          type: 'array',
          items: { type: 'number' },
          description: 'Filter tasks by feeling/satisfaction ratings (1-5)',
        },
        populatePauses: {
          type: 'boolean',
          description: 'Include pause/break information in task details',
        },
        populateExpenses: {
          type: 'boolean',
          description: 'Include expense information in task details',
        },
        populateNotes: {
          type: 'boolean',
          description: 'Include notes in task details',
        },
        populateTags: {
          type: 'boolean',
          description: 'Include tag details in task information',
        },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Task ID' },
              description: { type: 'string', description: 'Task description' },
              projectTitle: { type: 'string', description: 'Project name' },
              duration: { type: 'number', description: 'Duration in seconds, including breaks' },
              durationBreak: { type: 'number', description: 'Breaks in seconds, logged and automatic' },
              durationBreakAutomatic: { type: 'number', description: 'The automatic part of durationBreak in seconds' },
              hours: { type: 'number', description: 'Hours component' },
              minutes: { type: 'number', description: 'Minutes component' },
            },
          },
          description: 'List of tasks matching the criteria',
        },
        totalCount: { type: 'number', description: 'Entries matching the criteria across all pages' },
      },
      required: ['tasks'],
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'task_create',
    title: 'Create Task',
    description: 'Use this when the user wants to add a time entry for work that is already done, instead of using the timer. Takes the project by its name (`project`) or by its ID (`projectId`), so it needs no project_list call first: if the name matches no project or several, nothing is created and the result lists the candidates.',
    inputSchema: {
      type: 'object',
      properties: {
        ...PROJECT_REFERENCE_PROPERTIES,
        startDateTime: {
          type: 'string',
          format: 'date-time',
          description: 'When the work started in ISO 8601 format (e.g., "2025-10-08T09:00:00Z")',
        },
        endDateTime: {
          type: 'string',
          format: 'date-time',
          description: 'Optional end time in ISO 8601 format. If provided, creates a completed task.',
        },
        description: {
          type: 'string',
          description: 'Optional description of what work was done',
        },
        billable: {
          type: 'boolean',
          description: 'Whether this task should be billable to the client. Defaults to project setting.',
        },
      },
      required: ['startDateTime'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The ID of the newly created task',
        },
        duration: {
          type: 'number',
          description: 'Duration of the task in seconds (if endDateTime was provided)',
        },
        action: {
          type: 'string',
          enum: ['created'],
          description: 'What happened to the task (the rest of the object is the full task)',
        },
      },
      required: ['id'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'task_update',
    title: 'Update Task',
    description: 'Use this when the user wants to modify details of an existing time entry such as times, description, or billing status.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The task ID to update',
        },
        description: {
          type: 'string',
          description: 'Updated task description',
        },
        startDateTime: {
          type: 'string',
          format: 'date-time',
          description: 'Updated start time in ISO 8601 format',
        },
        endDateTime: {
          type: 'string',
          format: 'date-time',
          description: 'Updated end time in ISO 8601 format',
        },
        billable: {
          type: 'boolean',
          description: 'Updated billable status',
        },
        paid: {
          type: 'boolean',
          description: 'Mark task as paid (for invoicing)',
        },
        billed: {
          type: 'boolean',
          description: 'Mark task as billed (invoice sent to client)',
        },
      },
      required: ['id'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: {
          type: 'boolean',
          description: 'Whether the update was successful',
        },
        id: {
          type: 'string',
          description: 'The updated task ID',
        },
        action: {
          type: 'string',
          enum: ['updated'],
          description: 'What happened to the task (the rest of the object is the full task)',
        },
      },
      required: ['success'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'task_delete',
    title: 'Delete Task',
    description: 'Use this when the user wants to permanently delete a time entry. WARNING: This is a destructive operation that cannot be undone.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The task ID to delete permanently',
        },
      },
      required: ['id'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: {
          type: 'boolean',
          description: 'Whether the deletion was successful',
        },
        deletedId: {
          type: 'string',
          description: 'The ID of the deleted task',
        },
      },
      required: ['success'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'task_get',
    title: 'Get Task',
    description: 'Returns one time entry\'s details to you. It shows nothing to the user. Use it when you need an entry\'s current values, such as before an update. An automatic break on an entry is time the organization\'s break rules deducted because too little break was logged that day.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The task ID to retrieve',
        },
      },
      required: ['id'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Task ID',
        },
        description: {
          type: 'string',
          description: 'Task description',
        },
        projectTitle: {
          type: 'string',
          description: 'Associated project title',
        },
        startDateTime: {
          type: 'string',
          description: 'Start date and time',
        },
        endDateTime: {
          type: 'string',
          description: 'End date and time',
        },
        duration: {
          type: 'number',
          description: 'Duration in seconds, including breaks',
        },
        durationBreak: {
          type: 'number',
          description: 'Breaks in seconds, logged and automatic',
        },
        durationBreakAutomatic: {
          type: 'number',
          description: 'The automatic part of durationBreak in seconds',
        },
        billable: {
          type: 'boolean',
          description: 'Whether the task is billable',
        },
      },
      required: ['id'],
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },

  // Authentication
  {
    name: 'auth_configure',
    title: 'Configure API Authentication',
    description: 'Use this when the user needs to configure API key authentication for the Timesheet MCP server. NOTE: This will be deprecated once OAuth 2.1 is implemented.',
    inputSchema: {
      type: 'object',
      properties: {
        apiKey: {
          type: 'string',
          description: 'The API key for authenticating with the Timesheet API',
          minLength: 1,
        },
        baseUrl: {
          type: 'string',
          format: 'uri',
          description: 'Optional custom API base URL (e.g., "https://api-test.timesheet.io" for testing)',
        },
      },
      required: ['apiKey'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: {
          type: 'boolean',
          description: 'Whether authentication was configured successfully',
        },
      },
      required: ['success'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
  },

  // ============================================================================
  // Reports API - Document Reports
  // ============================================================================
  {
    name: 'report_document_get',
    title: 'Get Document Report Data',
    description: 'Use this when the user wants to retrieve formatted document/invoice data including tasks, expenses, and financial calculations. Returns JSON data ready for display.',
    inputSchema: {
      type: 'object',
      properties: {
        documentId: {
          type: 'string',
          description: 'The unique identifier of the document/invoice to retrieve',
        },
      },
      required: ['documentId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        documentTitle: { type: 'string', description: 'Document title' },
        invoiceNumber: { type: 'string', description: 'Invoice number' },
        totalAmount: { type: 'string', description: 'Formatted total amount' },
        tasks: { type: 'array', description: 'List of task items' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'report_document_pdf',
    title: 'Generate Document PDF',
    description: 'Use this when the user wants to generate and download a PDF version of a document/invoice. The PDF is attached to the result as a file (up to 5 MB).',
    inputSchema: {
      type: 'object',
      properties: {
        documentId: {
          type: 'string',
          description: 'The unique identifier of the document/invoice to generate PDF for',
        },
      },
      required: ['documentId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', description: 'Whether PDF was generated successfully' },
        size: { type: 'number', description: 'PDF file size in bytes' },
        fileName: { type: 'string', description: 'File name of the attached PDF' },
        message: { type: 'string', description: 'Status message' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'report_document_xml',
    title: 'Generate Document XML',
    description: 'Use this when the user wants to generate XML representation of a document for e-invoicing (Zugferd, XRechnung, ebInterface). Returns XML data for electronic invoice processing.',
    inputSchema: {
      type: 'object',
      properties: {
        documentId: {
          type: 'string',
          description: 'The unique identifier of the document/invoice to generate XML for',
        },
      },
      required: ['documentId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', description: 'Whether XML was generated successfully' },
        xml: { type: 'string', description: 'XML content' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },

  // ============================================================================
  // Reports API - Task Reports
  // ============================================================================
  {
    name: 'report_task_get',
    title: 'Get Task Report Data',
    description: 'Use this when the user wants to retrieve formatted task data including time tracking, rates, and project details.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: {
          type: 'string',
          description: 'The unique identifier of the task to retrieve report data for',
        },
      },
      required: ['taskId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        taskDate: { type: 'string', description: 'Formatted task date' },
        taskDuration: { type: 'string', description: 'Formatted duration' },
        projectName: { type: 'string', description: 'Project name' },
        taskTotal: { type: 'string', description: 'Formatted total amount' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'report_task_pdf',
    title: 'Generate Task PDF',
    description: 'Use this when the user wants to generate and download a PDF report for a specific task. The PDF is attached to the result as a file (up to 5 MB).',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: {
          type: 'string',
          description: 'The unique identifier of the task to generate PDF for',
        },
      },
      required: ['taskId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', description: 'Whether PDF was generated successfully' },
        size: { type: 'number', description: 'PDF file size in bytes' },
        fileName: { type: 'string', description: 'File name of the attached PDF' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },

  // ============================================================================
  // Reports API - Expense Reports
  // ============================================================================
  {
    name: 'report_expense_get',
    title: 'Get Expense Report Data',
    description: 'Use this when the user wants to retrieve formatted expense data including amounts and receipt information.',
    inputSchema: {
      type: 'object',
      properties: {
        expenseId: {
          type: 'string',
          description: 'The unique identifier of the expense to retrieve report data for',
        },
      },
      required: ['expenseId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        expenseDate: { type: 'string', description: 'Formatted expense date' },
        expenseAmount: { type: 'string', description: 'Formatted amount' },
        expenseDescription: { type: 'string', description: 'Expense description' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'report_expense_pdf',
    title: 'Generate Expense PDF',
    description: 'Use this when the user wants to generate and download a PDF report for a specific expense including receipt images. The PDF is attached to the result as a file (up to 5 MB).',
    inputSchema: {
      type: 'object',
      properties: {
        expenseId: {
          type: 'string',
          description: 'The unique identifier of the expense to generate PDF for',
        },
      },
      required: ['expenseId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', description: 'Whether PDF was generated successfully' },
        size: { type: 'number', description: 'PDF file size in bytes' },
        fileName: { type: 'string', description: 'File name of the attached PDF' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },

  // ============================================================================
  // Reports API - Note Reports
  // ============================================================================
  {
    name: 'report_note_get',
    title: 'Get Note Report Data',
    description: 'Use this when the user wants to retrieve formatted note data including content and attachments.',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: {
          type: 'string',
          description: 'The unique identifier of the note to retrieve report data for',
        },
      },
      required: ['noteId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        noteDate: { type: 'string', description: 'Formatted note date' },
        noteContent: { type: 'string', description: 'Note content' },
        noteAuthor: { type: 'string', description: 'Note author name' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'report_note_pdf',
    title: 'Generate Note PDF',
    description: 'Use this when the user wants to generate and download a PDF report for a specific note including images. The PDF is attached to the result as a file (up to 5 MB).',
    inputSchema: {
      type: 'object',
      properties: {
        noteId: {
          type: 'string',
          description: 'The unique identifier of the note to generate PDF for',
        },
      },
      required: ['noteId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', description: 'Whether PDF was generated successfully' },
        size: { type: 'number', description: 'PDF file size in bytes' },
        fileName: { type: 'string', description: 'File name of the attached PDF' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },

  // ============================================================================
  // Reports API - Export Generation
  // ============================================================================
  {
    name: 'export_generate',
    title: 'Generate Timesheet Export',
    description: 'Use this when the user wants to export their timesheet data in Excel (xlsx), CSV, or PDF format. Returns a download URL for the export file.',
    inputSchema: {
      type: 'object',
      properties: {
        report: {
          type: 'number',
          description: 'Report type identifier. Use export_report_types to get available types.',
        },
        startDate: {
          type: 'string',
          description: 'Start date for the export period (YYYY-MM-DD format)',
        },
        endDate: {
          type: 'string',
          description: 'End date for the export period (YYYY-MM-DD format)',
        },
        ...exportSettingProperties('export'),
      },
      required: ['report', 'startDate', 'endDate'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Signed download URL for the export file' },
      },
      required: ['url'],
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'export_send',
    title: 'Send Export via Email',
    description: 'Use this when the user wants to generate and send a timesheet export directly to an email address, as an Excel, CSV, or PDF file.',
    inputSchema: {
      type: 'object',
      properties: {
        email: {
          type: 'string',
          description: 'Email address to send the export to',
        },
        report: {
          type: 'number',
          description: 'Report type identifier. Use export_report_types to get available types.',
        },
        startDate: {
          type: 'string',
          description: 'Start date for the export period (YYYY-MM-DD)',
        },
        endDate: {
          type: 'string',
          description: 'End date for the export period (YYYY-MM-DD)',
        },
        ...exportSettingProperties('export'),
      },
      required: ['email', 'report', 'startDate', 'endDate'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', description: 'Whether email was sent successfully' },
        email: { type: 'string', description: 'Email address the export was sent to' },
      },
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: true,
    },
  },
  {
    name: 'export_from_template',
    title: 'Export from Template',
    description: 'Use this when the user wants to generate an export using a previously saved template with specific date range.',
    inputSchema: {
      type: 'object',
      properties: {
        templateId: {
          type: 'string',
          description: 'The template ID to use. Use export_template_list to find available templates.',
        },
        startDate: {
          type: 'string',
          description: 'Start date for the export period (YYYY-MM-DD)',
        },
        endDate: {
          type: 'string',
          description: 'End date for the export period (YYYY-MM-DD)',
        },
      },
      required: ['templateId', 'startDate', 'endDate'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', description: 'Whether export was generated successfully' },
        templateId: { type: 'string', description: 'The template the export was generated from' },
        url: { type: 'string', description: 'Signed download URL for the export file' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },

  // ============================================================================
  // Reports API - Export Configuration
  // ============================================================================
  {
    name: 'export_fields',
    title: 'Get Export Fields',
    description: 'Use this when the user wants to see what fields/columns are available for customizing exports.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['project', 'team', 'task', 'todo'],
          description: 'Scope filter for fields. Defaults to "task" on the server.',
        },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        fields: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              fieldId: { type: 'string' },
              name: { type: 'string' },
              type: { type: 'string' },
            },
          },
        },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'export_report_types',
    title: 'Get Export Report Types',
    description: 'Use this when the user wants to see what report types are available for export (e.g., detailed, summary, by project).',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    outputSchema: {
      type: 'object',
      properties: {
        reports: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'number', description: 'Report type ID to use with export_generate' },
              name: { type: 'string', description: 'Report name' },
              description: { type: 'string', description: 'Report description' },
            },
          },
        },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },

  // ============================================================================
  // Reports API - Export Templates
  // ============================================================================
  {
    name: 'export_template_list',
    title: 'List Export Templates',
    description: 'Returns the user\'s saved export templates to you, with their IDs. It shows nothing to the user: use it to find the template for export_from_template. show_export_templates is the tool that shows the user their templates.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Maximum number of templates to return',
        },
        page: {
          type: 'number',
          description: 'Page number for pagination (1-based)',
        },
        search: {
          type: 'string',
          description: 'Search templates by name',
        },
        sort: {
          type: 'string',
          enum: ['alpha', 'name', 'created', 'lastUpdate'],
          description: 'Sort field',
        },
        order: {
          type: 'string',
          enum: ['asc', 'desc'],
          description: 'Sort order',
        },
      },
    },
    outputSchema: {
      type: 'object',
      properties: {
        templates: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'Template ID' },
              name: { type: 'string', description: 'Template name' },
              format: { type: 'string', description: 'Export format' },
            },
          },
        },
        totalCount: { type: 'number', description: 'Total number of templates' },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'export_template_get',
    title: 'Get Export Template',
    description: 'Use this when the user wants to view details of a specific export template.',
    inputSchema: {
      type: 'object',
      properties: {
        templateId: {
          type: 'string',
          description: 'The template ID to retrieve',
        },
      },
      required: ['templateId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        report: { type: 'number' },
        format: { type: 'string' },
        teamIds: { type: 'array', items: { type: 'string' } },
        projectIds: { type: 'array', items: { type: 'string' } },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'export_template_create',
    title: 'Create Export Template',
    description: 'Use this when the user wants to save their export configuration as a reusable template.',
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Template name',
        },
        report: {
          type: 'number',
          description: 'Report type identifier. Use export_report_types to get available types.',
        },
        ...exportSettingProperties('template'),
        email: {
          type: 'string',
          description: 'Default recipient for exports from this template that are sent by email',
        },
      },
      required: ['name'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Created template ID' },
        name: { type: 'string', description: 'Template name' },
      },
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      openWorldHint: false,
    },
  },
  {
    name: 'export_template_update',
    title: 'Update Export Template',
    description: 'Use this when the user wants to modify an existing export template.',
    inputSchema: {
      type: 'object',
      properties: {
        templateId: {
          type: 'string',
          description: 'Template ID to update',
        },
        name: {
          type: 'string',
          description: 'New template name. Leave it out to keep the current one.',
        },
        report: {
          type: 'number',
          description: 'New report type (IDs from export_report_types). Leave it out to keep the current one.',
        },
        ...exportSettingProperties('update'),
        email: {
          type: 'string',
          description: 'New default recipient for exports from this template that are sent by email. Leave it out to keep it, or pass an empty string to clear it.',
        },
      },
      required: ['templateId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
      },
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'export_template_delete',
    title: 'Delete Export Template',
    description: 'Use this when the user wants to delete an export template. This cannot be undone.',
    inputSchema: {
      type: 'object',
      properties: {
        templateId: {
          type: 'string',
          description: 'Template ID to delete',
        },
      },
      required: ['templateId'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', description: 'Whether deletion was successful' },
        deletedId: { type: 'string', description: 'Deleted template ID' },
      },
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },

  // Statistics
  {
    name: 'statistics_get',
    title: 'Get Statistics',
    description: 'Returns the hours of a date range to you: totals, the billable share, the breakdown by project and the hours per day. It shows nothing to the user: use it when you need the numbers for something else, such as comparing periods, a calculation, or a report you write. show_statistics is the tool that answers the user\'s question about their hours with a card. Covers up to one year (366 days) per call; for a longer period, call it once per year. The totals include the running timer\'s time so far when it matches the filters.',
    inputSchema: {
      type: 'object',
      properties: {
        startDate: {
          type: 'string',
          format: 'date',
          description: 'Start date for the statistics period (YYYY-MM-DD)',
        },
        endDate: {
          type: 'string',
          format: 'date',
          description: 'End date for the statistics period (YYYY-MM-DD)',
        },
        projectId: {
          type: 'string',
          description: 'Filter statistics for a specific project',
        },
        projectIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Filter statistics for multiple projects',
        },
        teamId: {
          type: 'string',
          description: 'Filter statistics for a specific team',
        },
        teamIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Filter statistics for multiple teams',
        },
        tagIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Filter statistics by tag IDs',
        },
        userIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Filter statistics by user IDs',
        },
        filter: {
          type: 'string',
          enum: ['all', 'billable', 'notBillable', 'paid', 'unpaid', 'billed', 'notBilled', 'outstanding'],
          description: 'Filter by billing/payment status',
        },
      },
      required: ['startDate', 'endDate'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        totalHours: { type: 'number', description: 'Total hours tracked' },
        billableHours: { type: 'number', description: 'Billable hours' },
        nonBillableHours: { type: 'number', description: 'Non-billable hours' },
        totalTasks: { type: 'number', description: 'Total number of tasks' },
        totalBreakHours: { type: 'number', description: 'Total break hours' },
        startDate: { type: 'string', description: 'Period start date' },
        endDate: { type: 'string', description: 'Period end date' },
        runningTimer: {
          type: 'object',
          description: 'The running timer, already included in the totals; absent when no timer runs or it does not match the filters',
          properties: {
            projectTitle: { type: 'string', description: 'Project of the running timer' },
            status: { type: 'string', description: 'running or paused' },
            hours: { type: 'number', description: 'Hours so far, breaks included' },
          },
        },
      },
      required: ['totalHours', 'billableHours', 'startDate', 'endDate'],
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    },
  },

  // Feedback
  {
    name: 'feedback_send',
    title: 'Send Feedback',
    description: 'Use this when the user wants to tell the Timesheet team something about this connector: a tool that failed or returned a wrong result, something it cannot do, a confusing answer, or praise. You may suggest it when a tool could not do what the user wanted; send it only after the user agrees. Write the message yourself in a few sentences: what the user wanted, what happened and what they expected. Leave out secrets, and personal details the problem does not need. The message is emailed to Timesheet support together with the account\'s email address, so that support can answer. An account can send 5 a day.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: [...FEEDBACK_KINDS],
          description: 'bug: a tool failed or returned something wrong. missing_feature: the connector cannot do what the user wanted. confusing: a tool or its result was hard to use or understand. praise: something worked well. other: anything else.',
        },
        message: {
          type: 'string',
          minLength: 1,
          maxLength: FEEDBACK_MAX_MESSAGE,
          description: 'The feedback in a few sentences: what the user wanted, what happened and what they expected instead',
        },
        tool: {
          type: 'string',
          description: 'The tool the feedback is about, such as task_create, when it is about one',
        },
        assistant: {
          type: 'string',
          description: 'The app or assistant the user works in, such as Claude, ChatGPT or Microsoft 365 Copilot, when you know it',
        },
      },
      required: ['kind', 'message'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', description: 'Whether the feedback was sent' },
      },
      required: ['success'],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
] as ToolEntry[];

/**
 * A show_* tool: a data tool with a widget (TOOL_WIDGET_LINKS). It takes the same input and
 * returns the same result as the data tool, so the model calls one of the two, never both: the
 * show tool to show the user something, the data tool when it needs the values itself.
 */
function showTool(dataTool: string, name: string, title: string, description: string): ToolEntry {
  const source = CORE_TOOLS.find((tool) => tool.name === dataTool);
  if (!source) {
    throw new Error(`${name}: there is no data tool ${dataTool}`);
  }
  return { ...source, name, title, description };
}

/** The data tool behind each show tool, which runs the same handler. */
export const SHOW_TOOL_SOURCES: Readonly<Record<string, string>> = {
  show_timer: 'timer_status',
  show_projects: 'project_list',
  show_time_entries: 'task_list',
  show_statistics: 'statistics_get',
  show_export_templates: 'export_template_list',
};

const SHOW_TOOLS = [
  showTool(SHOW_TOOL_SOURCES.show_timer, 'show_timer', 'Show Timer',
    'Use this when the user wants to know what is running or to see their timer. Shows the timer as a card: the running entry with buttons to pause and stop it, or a project picker to start one. Returns the same data as timer_status, so one call is enough.'),
  showTool(SHOW_TOOL_SOURCES.show_projects, 'show_projects', 'Show Projects',
    'Use this when the user wants to see or list their projects. Shows them as a card. Takes the same filters and returns the same data as project_list, so one call is enough. To find a project\'s ID for another step, project_list is the tool: it shows nothing.'),
  showTool(SHOW_TOOL_SOURCES.show_time_entries, 'show_time_entries', 'Show Time Entries',
    'Use this when the user wants to see their time entries, such as what they tracked today or last week. Shows them as a card, grouped by day. Takes the same filters and returns the same data as task_list, so one call is enough. To find the entry to change or delete, task_list is the tool: it shows nothing.'),
  showTool(SHOW_TOOL_SOURCES.show_statistics, 'show_statistics', 'Show Statistics',
    'Use this when the user wants to know their hours in a period, such as how much they tracked this week or the hours per project last month. Shows the totals, the breakdown by project and the hours per day as a card. Takes the same filters and returns the same numbers as statistics_get, so one call is enough. Covers up to one year (366 days) per call. The totals include the running timer\'s time so far when it matches the filters.'),
  showTool(SHOW_TOOL_SOURCES.show_export_templates, 'show_export_templates', 'Show Export Templates',
    'Use this when the user wants to see their saved export templates. Shows them as a card, where the user picks a template and a period and creates the export. Returns the same data as export_template_list, so one call is enough.'),
];

export const TOOL_DEFINITIONS: readonly Tool[] = applyToolUiMeta(withAnnotationTitles([
  ...SHOW_TOOLS,
  ...CORE_TOOLS,
  ...EXTENDED_TOOL_DEFINITIONS,
] as ToolEntry[])) as unknown as Tool[];

/**
 * How to use the tools, sent with `initialize` and `server/discover`. Hosts hand it to the model
 * next to the tool list, also for users who have the connector without the Timesheet plugin.
 */
export const SERVER_INSTRUCTIONS = [
  'Timesheet is a time tracking service: a timer, time entries on projects, hours, exports, absences and team data.',
  '',
  'In apps that show cards, every action tool (such as timer_start, task_create and the update tools) and every show_* tool adds one card to the conversation. So use as few calls as the request needs:',
  '- To start the timer or add a time entry, call timer_start or task_create directly with the project\'s name in `project`. They need no timer_status or project_list call first: the result says when a timer is already running, or when the name matches no project or several.',
  '- The list, get and status tools return data to you and show nothing to the user. Use them when you need an ID or a value for another step.',
  '- To show the user their timer, projects, time entries, hours or export templates, call the matching show tool once, directly with the filters: show_timer, show_projects, show_time_entries, show_statistics or show_export_templates. It returns the same data as the list tool, so one call is enough.',
  '- A card shows the details, so one or two sentences are enough as the answer, without every value on it.',
  '',
  'Take IDs only from tool results, and don\'t show them to the user unless they ask.',
  '',
  'When a tool fails, returns a wrong result or cannot do what the user wanted, you may offer to send feedback to the Timesheet team with feedback_send. Send it only after the user agrees.',
].join('\n');

/** outputSchema per tool name, for projecting tools/call results through the protocol codec. */
export const TOOL_OUTPUT_SCHEMAS: ReadonlyMap<string, Tool['outputSchema']> = new Map(
  TOOL_DEFINITIONS.map((tool) => [tool.name, tool.outputSchema])
);
