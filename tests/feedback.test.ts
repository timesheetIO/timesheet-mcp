import { describe, expect, jest, test } from '@jest/globals';
import { TimesheetApiError } from '@timesheet/sdk';
import { feedbackEmail, FEEDBACK_MAX_MESSAGE, handleFeedbackSend } from '../src/feedback.js';
import { SERVER_INSTRUCTIONS, TOOL_DEFINITIONS } from '../src/tool-definitions.js';
import { TOOL_WIDGET_LINKS } from '../src/mcp-app-helpers.js';

const SERVER = { version: '3.2.0', hosted: true };

/** Calls feedback_send on a server whose API client is replaced by `post`. */
async function send(args: Record<string, unknown>, post: (path: string, data?: unknown) => Promise<unknown>) {
  return handleFeedbackSend({ webhooks: { http: { post } } } as any, args, SERVER);
}

describe('feedback_send', () => {
  const tool = TOOL_DEFINITIONS.find((t) => t.name === 'feedback_send') as any;

  test('asks the user first, and says what is sent with it', () => {
    expect(tool.description).toMatch(/^Use this when the user wants/);
    expect(tool.description).toMatch(/only after the user agrees/);
    expect(tool.description).toMatch(/email address/);
    expect(tool.description).not.toMatch(/when the user (asks|says)|if the user says/);
    expect(SERVER_INSTRUCTIONS).toMatch(/feedback_send\. Send it only after the user agrees/);
    expect(tool.annotations).toMatchObject({ title: 'Send Feedback', readOnlyHint: false, destructiveHint: false, openWorldHint: false });
    expect(tool.inputSchema.required).toEqual(['kind', 'message']);
    expect(TOOL_WIDGET_LINKS.feedback_send.widget).toBe('ResultCard');
  });

  test('the email names the kind, tool, assistant and server, then the message', () => {
    const email = feedbackEmail(
      { kind: 'missing_feature', tool: ' task_split\n', assistant: 'Claude', message: '  No tool splits an entry in two.  ' },
      SERVER
    );
    expect(email.subject).toBe('Missing feature: task_split');
    expect(email.message).toBe(
      'Kind: Missing feature\nTool: task_split\nAssistant: Claude\nMCP server: 3.2.0 (hosted)\n\nNo tool splits an entry in two.'
    );
    expect(email.text).toBe('No tool splits an entry in two.');
  });

  test('an unknown kind is other, and a long message is cut', () => {
    const email = feedbackEmail({ kind: 'rant', message: 'x'.repeat(FEEDBACK_MAX_MESSAGE + 100) }, { version: '3.2.0', hosted: false });
    expect(email.subject).toBe('Other');
    expect(email.text).toHaveLength(FEEDBACK_MAX_MESSAGE);
    expect(email.message).toContain('MCP server: 3.2.0 (local)');
  });

  test('posts subject and message to the feedback endpoint and confirms with a card', async () => {
    const post = jest.fn(async () => undefined);
    const result: any = await send({ kind: 'bug', tool: 'task_create', message: 'It booked the wrong day.' }, post);
    expect(post).toHaveBeenCalledWith('/v1/email/feedback/mcp', {
      subject: 'Bug: task_create',
      message: 'Kind: Bug\nTool: task_create\nMCP server: 3.2.0 (hosted)\n\nIt booked the wrong day.',
    });
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({
      success: true,
      kind: 'record',
      action: 'sent',
      record: { type: 'feedback', context: ['task_create'], text: 'It booked the wrong day.' },
    });
  });

  test('an empty message calls nothing', async () => {
    const post = jest.fn(async () => undefined);
    const result: any = await send({ kind: 'bug', message: '   ' }, post);
    expect(result.isError).toBe(true);
    expect(post).not.toHaveBeenCalled();
  });

  test('the daily limit and other failures name the support address', async () => {
    const limited: any = await send({ kind: 'bug', message: 'Again.' }, async () => {
      throw new TimesheetApiError('Too many', 429);
    });
    expect(limited.isError).toBe(true);
    expect(limited.content[0].text).toMatch(/limit of 5 feedback messages/);
    expect(limited.content[0].text).toContain('support@timesheet.io');

    const failed: any = await send({ kind: 'bug', message: 'Again.' }, async () => {
      throw new Error('socket hang up');
    });
    expect(failed.content[0].text).toContain('support@timesheet.io');
    expect(failed.structuredContent).toEqual({ success: false });
  });
});
