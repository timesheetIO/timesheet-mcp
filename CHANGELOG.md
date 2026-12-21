# Changelog

## [Unreleased]

### Added
- `feedback_send` sends feedback about the connector to the Timesheet team: a tool that failed or
  returned something wrong, a missing feature, a confusing answer, or praise. The assistant may
  suggest it when a tool could not do what the user wanted and sends it only after the user agrees.
  Support gets it by email with the account's address to reply to, plus the tool, the assistant and
  the server version. An account can send 5 a day. The result shows a "Feedback sent" card.
- `/.well-known/muse-challenge/<challenge>` serves the `MUSE_CHALLENGE` value for the server
  verification of Meta's Muse connector platform (hosted server only).
- Time entries show their breaks: the text of `task_list`, `show_time_entries`, `task_get`,
  `task_create` and `task_update` names them ("10h 0m incl. 1h 0m automatic break"), so the
  assistant sees them too. Automatic breaks, which the organization's break rules deduct when too
  little break was logged, are marked on the entry card and in the list. New field
  `durationBreakAutomatic`.

### Changed
- `timer_stop` is marked destructive: it ends the running entry for good, as no tool restarts it,
  and its `description` overwrites the timer's. Clients may ask for confirmation before stopping.
- A `timer_start` that starts nothing is no longer an error result. When the project is not clear
  or a timer already runs, the result says why, returns the timer as it is and carries
  `_meta["timesheet/notice"]` (`project` or `running`): hosts counted these answers as failed
  calls. It is an error only when the timer cannot be read.
- On an account without active projects, `timer_start` and `task_create` say so and tell the
  assistant to offer creating the project with `project_create`. Before, the text pointed to
  `project_list`, which came back empty, and a new account never got its timer.

### Removed
- `absence_create` and `absence_update` no longer take an attachment (`documentationUrl`,
  `fileName`, `fileUri`), and `absence_get` and `absence_list` no longer return one: a sick note
  is health data, which ChatGPT's directory forbids an app to collect (review of plugin 1.6.1,
  2026-11-25). An attachment passed anyway is not sent. Attachments stay in the apps.
- `organization_list` and `organization_get` return the organization without its `subscription`
  (billing contact, payment state): only `id`, `name`, `description`, `color`, `aiChatEnabled`,
  `permission` and `former`.

### Security
- The hosted server no longer writes the start of a non-Bearer `Authorization` header (a Basic
  credential or a raw key) to its logs, only the scheme name.

## [3.2.0] - 2026-11-16

Claude and ChatGPT show a card for every call of a tool that has one, and nothing in MCP Apps skips
a single call. An assistant that looked something up on the way to an action left a card for each
lookup: "start the first reply timer" showed four (a project search without a match, the timer
status, the full project list, and the started timer). Now one request leaves one card.

### Changed
- The tools that only read show no card any more: `timer_status`, `project_list`, `project_get`,
  `task_list`, `task_get`, `statistics_get`, `export_template_list` and `absence_get`. They return
  the same text and data as before.
- `timer_start` and `task_create` take the project by name in `project`, next to `projectId`.
  The server finds the active project: case, spaces and punctuation don't have to match, so
  "first reply" finds "FirstReply". A name that fits no project or several starts or creates
  nothing, and the result lists the candidates with their IDs. `projectId` is no longer required.
  A call without a project whose `description` is exactly a project's name is taken to mean that
  project.
- `timer_start` reports the timer that already runs (project and start time) in place of the
  API's bare refusal, so no `timer_status` call is needed first. The timer card then shows the
  running timer, or the project picker when the project was not clear.

### Added
- Five tools that show a card: `show_timer`, `show_projects`, `show_time_entries`,
  `show_statistics` and `show_export_templates`. Each takes the input and returns the result of
  its data tool (`timer_status`, `project_list`, `task_list`, `statistics_get`,
  `export_template_list`).
- `description` on `timer_start` and `timer_stop`: what the user works on is saved in the same
  call, without a `timer_update`.
- Server `instructions`, sent with `initialize` and `server/discover`: how the action, data and
  show tools fit together, for hosts that pass them to the model.

### Fixed
- `startDate` and `endDate` sent as full timestamps (`2026-11-12T00:00:00+01:00`), as assistants
  often write them, are passed on as the calendar dates written. The API takes the day only.

## [3.1.0] - 2026-11-10

3.0.0 never reached npm, so this is the first npm version with its changes (below). The hosted
server at `mcp.timesheet.io` has run 3.0.0 since 2026-11-02.

### Changed
- `statistics_get` reads the server's task totals (`POST /v1/tasks/breakdown`, plus one query for
  the billable share when no billing filter is set) instead of paging through up to 5,000 time
  entries. The totals are complete for any number of entries, so `truncated` is gone from the
  result.
- `statistics_get` counts the running or paused timer's time so far when it matches the filters,
  as the apps' day and week totals do. The result names it in `runningTimer`, and the text says it
  is already counted.
- `statistics_get` accepts `notBilled` as `filter`.
- Built on `@timesheet/sdk` 1.5.0 (`tasks.breakdown()`), up from 1.3.1.

### Added
- `team_list` filters: `teamIds`, `managed` (teams the user manages), `manageable` (teams the
  user may create projects, tags and rates in) and `memberUserId` (teams a user is an active
  member of).
- `includeFormer` on `team_list`, `project_list` and `organization_list`: also list the teams,
  projects and organizations the user left that still hold their own time or contract, read-only.
- `former` on `organization_member_list` (only former members) and `autoJoinProjects` on
  `team_member_list`.

## [3.0.0] - 2026-11-02

Not published to npm; these changes first ship there in 3.1.0.

### Changed
- `project_list` and `task_list`, and their `limit` parameters, no longer word their guidance as "when the
  user asks": Microsoft's agent store refuses descriptions that read like instructions about what a
  user says. Same meaning.
- Built on MCP SDK 2.3.1 (`@modelcontextprotocol/server` and `@modelcontextprotocol/client` 2.3.1,
  `@modelcontextprotocol/node` 2.1.1), up from 2.1.0. The server already builds one instance per
  request and per stdio connection, which 2.3.0 requires.
- `openWorldHint` is `false` on every tool that stays in the user's own Timesheet account. Only
  `export_send` and the three `*_member_add` tools, which email any address, keep `true`.
- `absence_reject`, `absence_cancel`, `contract_suspend` and `contract_terminate` are marked
  destructive.
- All 19 `*_update` tools are marked destructive: an update overwrites existing values, which the
  MCP spec does not count as additive. Clients may ask for confirmation before an update.
- `expense_refund` is renamed `expense_set_refunded` (breaking for callers that use the old name).
  It only sets the expense's refunded flag; the old name read as if it paid out a refund.
- The hosted endpoint's tools declare OAuth in `securitySchemes`, with a copy in `_meta`.
- The protected resource metadata and `securitySchemes` add the `email` scope to `openid` and
  `profile`, so ChatGPT can apply workspace domain restrictions with the verified address from
  `/oauth2/userinfo`. The authorization server ignores scopes, so existing sign-ins keep working.
- Widget resources name `https://mcp.timesheet.io` as their ChatGPT widget domain
  (`openai/widgetDomain`).
- The timer widgets show hours and minutes (`1:24`), like the web app, and update once a minute.

### Added
- `title` on `export_generate`, `export_send`, `export_template_create` and `export_template_update`:
  the heading printed at the top of a PDF export, such as "Hours report, Jane Smith", in place of
  the report's name. Excel and CSV exports have no title row. On `export_template_update`, leaving
  it out keeps the template's title and an empty string clears it. `export_from_template` carries
  the template's title, and `export_template_get` names it in its text.
- `exportedFields` on `export_generate`, `export_send`, `export_template_create` and
  `export_template_update`: the columns, in order, as field IDs from `export_fields`. The server
  builds the columns the API takes from the report type's field scope, as the web app does: name,
  position, project or team field, custom field data. An unknown ID, or columns for a report type with
  fixed ones, is refused before the export runs. `export_fields` lists every field in its text (it
  stopped at ten), and `export_report_types` names the field scope of each report type that takes
  columns.
- Every write tool now answers with a confirmation card in the ResultCard widget: what was created,
  changed or deleted, its name, project or member, and the key values (date, amount, duration, changed
  fields). Microsoft's agent store asks for a card after every completed action; ChatGPT and Claude
  show it too. Deletes read the record first so the card can name it, and still delete if that read
  fails. `structuredContent` keeps its earlier fields and adds `kind: 'record'`, `action` and `record`.
- The HTTP server allows the Microsoft 365 Copilot widget host for `mcp.timesheet.io`
  (`https://2d696c5327cc51d6dfd953cf1968bab6.widget-renderer.usercontent.microsoft`) in CORS, for the
  Timesheet agent in `apps/app-microsoft-365`.
- `/.well-known/openai-apps-challenge` serves the `OPENAI_APPS_CHALLENGE` token for the ChatGPT
  plugin directory's domain check.
- The live timer opens from ChatGPT's sidebar (`timer_sidebar`, "Timesheet IO") and as a tab beside
  a conversation (`timer_panel`, "Timer"), through OpenAI's MCP Extensions entrypoints. Both tools
  are for the user and the widgets only (`visibility: ["app"]`); other hosts ignore the entrypoints.
- Timer results say when the server read the timer (`_meta["timesheet/observedAt"]`), so the
  widgets can tell which copy of the timer is the latest.
- MCP Events (draft SEP-3415; ChatGPT Work chats): `events/list`, `events/subscribe` and
  `events/unsubscribe`, advertised as `capabilities.events` (the design sketch ChatGPT reads) and
  `capabilities.extensions["io.modelcontextprotocol/events"]`. Ten events (`timer.start`,
  `timer.stop`, `timer.pause`, `timer.resume`, `task.create`, `task.update`, `project.create`,
  `project.update`, `todo.create`, `todo.update`), webhook delivery only, no arguments, no replay.
  The backend stores, verifies and delivers the subscriptions (`POST /v1/webhooks/subscribe`,
  `/unsubscribe`). Errors use the sketch's codes ChatGPT implements (-32011 to -32015).

### Fixed
- `export_send` took only the format, teams, projects and file name, so a mailed export left out
  the members, tags, entry type, billing filter, split, totals row and columns asked for. It now
  takes every setting `export_generate` takes.
- `export_template_update` changed only the name, report type, format, teams and projects. It now
  takes every template field: members, tags, entry type, billing filter, split, totals row, email,
  file name and columns as well. Each is optional and a left-out one keeps the stored value; an
  empty array removes a filter and an empty string clears the email or file name. `name` is
  optional too: without it the server reads the template and sends its current name, as earlier
  Reports API versions refuse an update without one. `export_template_create` also takes `tagIds`.
- `splitTask` read "split multi-day tasks into separate rows" on the export and template tools. It
  splits each entry at its breaks, one row per stretch of work, as the descriptions now say.
- `export_template_get` names every stored setting in its text, not only the format and report type
  (report type 0 read "N/A"), and the template create and update results list them too.
  `export_template_list` lists every template of the page in its text (it stopped at ten) with its
  report type and PDF title. claude.ai hands the model only the text of a result.
- `contract_suspend` answered "Contract … suspendd". Its text now says "suspended".
- A timer card in an earlier message no longer counts on after its entry ended. The timer widgets
  of a conversation and the sidebar share the latest timer in the browser: a card follows the entry
  it showed running and stops once that entry is paused or stopped elsewhere. A card shown again
  with a copy over a minute old (a reopened conversation, the tab back in view) reads the timer
  once through `timer_panel`, for all cards on the page, which also catches a timer stopped in
  another app.
- A feature the user's plan lacks links to the plans page, `https://timesheet.io/en/pricing`. The
  old link, `https://timesheet.io/subscription/edit`, was a 404. The result's `upgradeUrl` is now
  `plansUrl`.

## [2.0.2] - 2026-09-27

### Fixed
- Results name the IDs a follow-up call needs in their text. Hosts that show a widget, such as
  claude.ai, give the model only that text, so asking Claude to start a timer on a project made it
  guess the project ID. Time entries also give their date, times and project there.
- Every tool carries `annotations.title`, which the Claude directory lists. The 41 core tools set
  only the top-level `title`.
- `contract_create` and `contract_update` describe work days as the API stores them: seven
  characters from Monday, 1 for a work day and 0 for a day off, such as `1111100`. The old example
  `MTWTF--` saved a contract without work days.
- The widgets report version 2.0.2 to the host instead of 2.0.0.

## [2.0.1] - 2026-09-27

### Fixed
- The `summarize` option of `export_generate` and `export_template_create` is described as what
  it does: it adds a totals row after the entries. The old text said it replaced the entries, so
  clients left it off when a user asked for totals.

## [2.0.0] - 2026-09-24

### Breaking
- Built on the v2 MCP SDK (`@modelcontextprotocol/server` and `@modelcontextprotocol/node`).
  `TimesheetMCPServer.getServer()` now returns a v2 `Server`, and `runStdio()` returns its handle
  synchronously. Running the server with `npx @timesheet/mcp` or the hosted endpoint is unaffected.
- Requires Node.js 20 or higher.
- The hosted endpoint no longer offers `auth_configure`. Each request brings its own credentials
  there, so the tool changed nothing and still reported success. The local server keeps it.
- The `/components` route and the separate component server are gone. They served the widget
  files over plain HTTP before MCP Apps resources existed.

### Added
- MCP 2026-07-28 support next to the earlier protocol versions, on the same endpoint and over
  stdio. 2026 clients get `server/discover` and cache hints; current clients keep the same path.
- Result cards (MCP Apps) for `task_create` and `task_update`, the export tools and the absence
  tools. A pending absence can be cancelled from its card.
- The hosted server answers requests without credentials with a 401 and a `WWW-Authenticate`
  header pointing at the protected resource metadata, so OAuth clients can sign in. API keys
  (`Bearer ts_...`) keep working.
- `report_document_pdf`, `report_task_pdf`, `report_expense_pdf` and `report_note_pdf` attach the
  PDF to the result (up to 5 MB). They used to generate it and drop it.
- `timer_stop` reports the entry it saved, and the timer card shows it with a way to start again.
- `task_list` reports how many entries match across all pages, and `statistics_get` says when it
  could not read every entry (over 5,000).
- `timer_update` accepts the start time, entry type, distance and phone number, so the timer
  card's edit form saves every field.
- `TIMESHEET_REPORTS_URL` points the reports API somewhere else, as `TIMESHEET_API_URL` does for
  the API.
- The MCP Registry entry lists the hosted server, and each release publishes it.

### Changed
- The widgets are redesigned as cards that follow the host's light or dark theme and language,
  and are about 590 KB each instead of 770 KB to 1.2 MB.
- Widget actions update the model context instead of posting a chat message, and the timer no
  longer polls.
- Protocol errors follow the v2 SDK: an unknown tool returns -32602, and messages no longer start
  with `MCP error N:`.
- The authorization server metadata on the MCP origin is a live copy of the API's.
- `statistics_get` accepts ranges of up to a year (366 days).
- The HTTP server listens on 127.0.0.1 unless `HOST` is set. The container image sets 0.0.0.0.

### Security
- A tool named after an object property such as `constructor` returned the server's API client,
  credentials included. Tool names now resolve to tools only.
- `statistics_get` with a range such as 1970 to 9999 built millions of daily rows and ran the
  server out of memory. Such ranges are now refused before any API call.
- An OAuth access token the API no longer accepts, for example after signing out, gets a 401 with
  `invalid_token` instead of failing every tool call, so the client refreshes or signs in again.
- When the HTTP server runs on `TIMESHEET_API_TOKEN`, a web page from another origin can no longer
  use that key, and the CORS patterns are anchored. JSON-RPC batches are limited to 20 requests.
- The widget libraries are build-time dependencies now, and four unused packages are gone, so an
  install pulls in 128 fewer packages and the runtime dependencies have no known vulnerabilities.
  axios is held at 1.20 or later until `@timesheet/sdk` 1.3.2 ships it.

### Fixed
- `timer_update` declared an output schema its result did not match, so clients that check
  results rejected every update. The timer tools now declare what they return, and a test checks
  every tool's result against its schema.
- A tool call without `arguments` failed with a protocol error for several tools.
- `export_from_template` returns a download link instead of dropping the file.
- `format: "pdf"` on `export_generate` and `export_send` delivers a real PDF. The reports service
  used to write an Excel workbook under a `.pdf` name; it now renders every report type as a PDF
  table (needs the reports service from the same release).
- Statistics are exact up to 5,000 entries (they stopped at 500), entries that two pages both
  return are counted once, and daily bars no longer shift by a day east of UTC.
- Project colours set in the Android app show in the cards, and a project without a colour no
  longer turns black.
- The timer text for the model names the project and description.
- Cards whose tool failed or was cancelled show that, instead of loading forever.
- A card action that fails shows an error and is not reported to the model as done. Forms keep
  what was typed.
- Times from the cards carry the local offset instead of UTC, so an entry started near midnight
  no longer lands on the wrong day.
- The timer card's edit form saves every field, and the start can move to an earlier day. The
  expense form's "Refunded" switch is saved. The timer lists all projects, not only the first 100.
- Durations no longer show a minute short, and numbers, dates, filter names and form texts
  follow the host's language.
- A link the host refuses to open offers its URL to copy, and is not reported as downloaded.
- The cards follow the system theme when the host sends none, keep clear of safe areas in
  fullscreen, and hide tool buttons in hosts that cannot call tools.
- Contrast meets WCAG AA (focus rings, dropdowns, badges, chart bars, dark mode text), tap
  targets are at least 44px, and the export card's fields are labelled for screen readers.

## [1.2.1] - 2026-09-01

### Fixed
- Server now starts under `npx`. The main-guard compared `import.meta.url` against
  `process.argv[1]`, but npx runs the bin through a symlink in `node_modules/.bin`, so
  argv[1] was the link while `import.meta.url` was the real file. The guard was never
  true, nothing started, and the process exited 0 in silence. This is the same failure
  1.2.0 fixed for Windows, arriving by a different route. Both entry points (`index.ts` and
  `component-server.ts`) now resolve the entry path with `realpathSync` before comparing.

### Changed
- Package metadata for npm: `homepage` now points at timesheet.io, and `author` is
  normalized to `timesheet.io <support@timesheet.io>` across every Timesheet package.
- Copyright reassigned from the previous holder to `Timesheet - Mobile Time Tracking OG`,
  the registered company. The license itself is unchanged.

## [1.2.0] - 2026-05-29

### Changed
- Upgraded `@timesheet/sdk` to `1.2.0`
- List tools now call the SDK `search()` endpoint so filters that the plain list endpoint silently ignored are applied server-side: `absence_list`, `organization_list`, `todo_list`, `rate_list`, `note_list`, `expense_list`, `pause_list`, and the `team_list` / `project_list` tools

### Fixed
- Server now starts on Windows: the `import.meta.url === file://${process.argv[1]}` main-guard was always false on Windows (backslash argv path vs forward-slash file URL), so the process exited silently with code 0 and every stdio MCP client (Claude Desktop, Claude Code, Cursor) saw the connection close immediately. Both the stdio server (`index.ts`) and the component server (`component-server.ts`) now compare against `pathToFileURL(process.argv[1]).href`, which is correct on all platforms
- `contract_list` now filters by user: the SDK renamed `ContractListParams.userId` to `user`, so the value was previously sent under a parameter the API did not recognize and was ignored (the tool still accepts `userId` and maps it internally)
- Statistics aggregation no longer references the removed `Task.projectId` field; it reads the nested project object instead

## [1.1.0] - 2026-02-07

### Added
- **`statistics_get` MCP Tool**: New tool for aggregated time tracking statistics
  - Required params: `startDate`, `endDate` for defining the analysis period
  - Optional filters: `projectId`, `projectIds`, `teamId`, `teamIds`, `tagIds`, `userIds`, `filter`
  - Server-side aggregation: total hours, billable/non-billable breakdown, break hours, task count
  - Project breakdown with hours, percentage, task count per project
  - Daily hours with billable/non-billable/break split and zero-day fill
  - Weekly hours auto-computed when date range exceeds 14 days (grouped by ISO week)
  - Paginates up to 500 tasks (5 pages) for detailed breakdowns
- **Recharts Statistics Widget**: Interactive charts replacing CSS-based visualizations
  - `DailyChart`: Stacked `BarChart` with billable (green) and non-billable (amber) bars
  - `ProjectBreakdown`: Donut `PieChart` with project colors from SDK and side legend
  - `chartTheme.ts`: Theme-aware color palettes for light/dark mode
  - Auto-switches between daily and weekly chart views based on data range
  - Date range subtitle in widget header
  - 4-column summary grid (Total Hours, Billable Hours, Billable %, Tasks)
- **MCP Apps SDK Migration** (SEP-1865): Standardized widget communication protocol
  - `McpAppProvider.tsx` wraps all widget roots with `useApp()` hook
  - URI scheme: `ui://timesheet/<component>.html`
  - MIME type: `text/html;profile=mcp-app`
  - Metadata namespace: `_meta.ui.*` with OpenAI backward compatibility keys retained
  - `useDocumentTheme` from ext-apps/react replaces old theme hook

### Changed
- `Statistics` type interface extended with `nonBillableHours`, `totalTasks`, `totalBreakHours`, `startDate`/`endDate`, and richer project/daily/weekly breakdown fields
- `formatStatisticsResponse` now provides detailed text fallback with date range, project breakdown list, and daily summary for non-widget MCP clients
- Widget hooks (`useToolOutput`, `useCallTool`, `useTheme`, `useDisplayMode`) backed by MCP Apps SDK while preserving identical signatures
- `tsconfig.json` upgraded to `"module": "node16"` + `"moduleResolution": "node16"` for package.json `exports` support

### Removed
- `src/openai-helpers.ts` replaced by `src/mcp-app-helpers.ts`

### Dependencies
- Added `recharts` ^2.15.0
- Added `@modelcontextprotocol/ext-apps` ^1.0.1

## [1.0.4] - 2026-01-06

### Added
- OAuth 2.1 Authorization Server Metadata endpoint with PKCE support
  - `code_challenge_methods_supported: ['S256']` for ChatGPT compatibility
  - `authorization_endpoint`, `token_endpoint`, `registration_endpoint`
  - Serves metadata directly instead of redirecting

### Fixed
- Set `MCP_SERVER_URL` in Cloud Build for correct OAuth resource identifier
- Debug logging for environment variable troubleshooting

## [1.0.3] - 2026-01-06

### Added
- **Landing Page**: Modern dark-themed landing page at mcp.timesheet.io root
  - Installation instructions for Claude Code, Claude Desktop, and ChatGPT
  - Feature cards with gradient icons
  - Copy-to-clipboard code blocks
  - Responsive design with timesheet.io branding
- **Root URL Routing**: Serve landing page on GET, MCP protocol on POST at root
  - Content negotiation based on Accept header and User-Agent
  - Clean URL structure (mcp.timesheet.io instead of mcp.timesheet.io/mcp)
- **Reports API - Document Reports**: New tools for document/invoice data and PDF generation
  - `report_document_get` - Retrieve formatted document data with tasks, expenses, and financials
  - `report_document_pdf` - Generate PDF version of documents/invoices
  - `report_document_xml` - Generate e-invoicing XML (Zugferd, XRechnung, ebInterface)
- **Reports API - Task Reports**: New tools for task report data and PDFs
  - `report_task_get` - Retrieve formatted task data with time tracking and rates
  - `report_task_pdf` - Generate PDF report for a task
- **Reports API - Expense Reports**: New tools for expense report data and PDFs
  - `report_expense_get` - Retrieve formatted expense data with amounts
  - `report_expense_pdf` - Generate PDF report with receipt images
- **Reports API - Note Reports**: New tools for note report data and PDFs
  - `report_note_get` - Retrieve formatted note data with content
  - `report_note_pdf` - Generate PDF report with attachments
- **Reports API - Export Generation**: New tools for timesheet exports
  - `export_generate` - Generate Excel/CSV/PDF exports with filters and options
  - `export_send` - Send exports directly via email
  - `export_from_template` - Generate exports using saved templates
- **Reports API - Export Configuration**: New tools for export customization
  - `export_fields` - Get available export fields/columns
  - `export_report_types` - Get available report types
- **Reports API - Export Templates**: New tools for template management
  - `export_template_list` - List saved export templates
  - `export_template_get` - View template details
  - `export_template_create` - Save export configuration as template
  - `export_template_update` - Modify existing templates
  - `export_template_delete` - Delete templates
- **ExportWidget**: Interactive React widget for ChatGPT integration
  - Template selector dropdown with format indicators
  - Date range inputs with quick presets (This Month, Last Month, This Week, Last Week)
  - Template details display with format, summarize, and filter badges
  - Generate button with loading state and result feedback
  - Calls `export_from_template` via `useCallTool` hook
- Tag display in TaskList widget with colored chips
- TagList and TagItem components for displaying task tags
- Automatic tag population in task_list tool (populateTags default: true)
- Contrasting text color calculation for tag backgrounds
- Table-row layout for TaskListItem with 3 columns (time, details, duration)
- i18n translations for TaskList component strings (English and German)
- **Cloud Run Deployment**: Production-ready container deployment
  - Multi-stage Dockerfile for optimized builds
  - Cloud Build configuration (`cloudbuild.yaml`) for GitHub CI/CD
  - `.dockerignore` for efficient Docker builds
  - CORS configuration for Cloud Run domains

### Changed
- Enhanced all tool definitions with detailed titles and user-friendly descriptions
- Added comprehensive output schemas to document return values for all tools
- Added tool annotations (readOnlyHint, destructiveHint) for better UX
- Improved parameter descriptions with format specifications (date-time, date formats)
- Added validation constraints (minLength, minimum, maximum) to parameters
- Refactored Tailwind configuration to use CSS custom properties for theme colors
- TaskListItem now displays description and tags below project title
- Extracted hardcoded strings to i18n translation files in TaskListView and TaskListItem

## [1.0.1] - 2025-01-14

### Added
- Support for TIMESHEET_API_URL environment variable (undocumented, for testing)

### Fixed
- CI/CD pipeline issues
- Test suite compatibility
- npm publish workflow

## [1.0.0] - 2025-01-14

### Added
- Initial release of Timesheet MCP Server
- Timer management tools (start, stop, pause, resume, status, update)
- Task enhancement tools (add notes, expenses, pauses)
- Project management tools (list, create, update, delete)
- Task management tools (list, create, update, delete)
- Natural language support for timer operations
- Authentication configuration tool
- Comprehensive error handling
- Full integration with @timesheet/sdk
- Example usage documentation
- Support for retroactive time entries