# Installing the Timesheet MCP server

These steps are for an AI agent (such as Cline) that sets up the Timesheet MCP server for its user.
The server gives the agent the user's Timesheet account: timers, time entries, projects, statistics,
exports, absences and teams.

There are two ways to connect. Use the hosted server unless the user asks for a local one.

| | Hosted server (recommended) | Local server |
|---|---|---|
| Address | `https://mcp.timesheet.io` (the root path; `/mcp` does not exist) | `npx -y @timesheet/mcp` |
| Transport | Streamable HTTP | stdio |
| Sign-in | API key in the `Authorization` header (OAuth 2.1 also works in clients that support it) | API key in `TIMESHEET_API_TOKEN` |
| Needs | Nothing to install | Node.js 20 or higher |

## Step 1: Get an API key from the user

Both ways need a Timesheet API key. Ask the user for it; never make one up.

Tell the user where to create one: in the Timesheet web app (https://my.timesheet.io), open
**Integrations** > **API Keys**, select **New API Key**, name it, choose when it expires, and copy
the key. API access needs a Timesheet Pro plan or above.

Keep the key only in the MCP settings file. Do not write it into a project file, a commit or a chat
summary.

## Step 2a: Hosted server (recommended)

Add this entry to the `mcpServers` object of the MCP settings file (for Cline:
`cline_mcp_settings.json`, opened from the MCP Servers panel). Replace `your-api-key` with the
user's key and keep the word `Bearer`:

```json
{
  "mcpServers": {
    "timesheet": {
      "type": "streamableHttp",
      "url": "https://mcp.timesheet.io",
      "headers": {
        "Authorization": "Bearer your-api-key"
      }
    }
  }
}
```

`"type": "streamableHttp"` is required. Without it Cline uses the older SSE transport, which this
server does not offer.

## Step 2b: Local server

Use this when the user wants the server to run on their computer. Check `node --version` first: it
must be 20 or higher.

```json
{
  "mcpServers": {
    "timesheet": {
      "command": "npx",
      "args": ["-y", "@timesheet/mcp"],
      "env": {
        "TIMESHEET_API_TOKEN": "your-api-key"
      }
    }
  }
}
```

## Step 3: Check the connection

1. Save the settings file. The server should show as connected in the MCP Servers panel.
2. Call the `timer_status` tool (no arguments). A working setup answers with the running timer or
   says that no timer is running.
3. Optionally call `profile_get` to confirm which account is connected, and tell the user.

## If it fails

- **401 or an authentication error:** the key is wrong, expired or deleted, or the `Bearer ` prefix
  is missing in the hosted setup. Ask the user to check **Integrations** > **API Keys** and paste the
  key again without spaces or quotes.
- **404:** the URL has a path. Use `https://mcp.timesheet.io` exactly.
- **A tool says it needs a higher plan:** API access needs Timesheet Pro or above. Point the user to
  https://timesheet.io/en/pricing.
- **`npx` or `node` not found (local server):** install Node.js 20 or higher, or use the hosted
  server.

## Links

- Full guide: https://docs.timesheet.io/integrations/mcp-server/
- Support: support@timesheet.io
- Privacy policy: https://timesheet.io/en/privacy
