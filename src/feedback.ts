/**
 * feedback_send: the user tells the Timesheet team, through their assistant, what the connector
 * got wrong or lacks. The API emails it to support with the account's address as Reply-To
 * (POST /v1/email/feedback/mcp, which fixes the recipient and allows a few a day); this module
 * words the email.
 */
import { TimesheetApiError, type TimesheetClient } from '@timesheet/sdk';
import { formatRecordResultResponse } from './mcp-app-helpers.js';

/** What a feedback is about. The model picks one; anything else counts as "other". */
export const FEEDBACK_KINDS = ['bug', 'missing_feature', 'confusing', 'praise', 'other'] as const;

const KIND_LABELS: Record<string, string> = {
  bug: 'Bug',
  missing_feature: 'Missing feature',
  confusing: 'Confusing',
  praise: 'Praise',
  other: 'Other',
};

/** The longest message a feedback carries; the API caps the whole email at 5000 characters. */
export const FEEDBACK_MAX_MESSAGE = 4000;

/** Where a failed feedback tells the user to write instead. */
export const SUPPORT_EMAIL = 'support@timesheet.io';

export interface FeedbackEmail {
  subject: string;
  /** The plain-text body: the facts about the feedback, then the message. */
  message: string;
  /** The tool the feedback names, as one line. */
  tool?: string;
  /** The message as the user's assistant wrote it, for the confirmation card. */
  text: string;
}

/** A value the model wrote, as one line of at most `max` characters. */
function line(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const text = value.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : undefined;
}

/** The feedback email for the arguments of feedback_send. The message must not be empty. */
export function feedbackEmail(
  args: { kind?: unknown; message: string; tool?: unknown; assistant?: unknown },
  server: { version: string; hosted: boolean }
): FeedbackEmail {
  const kind = KIND_LABELS[String(args.kind)] ?? KIND_LABELS.other;
  const tool = line(args.tool, 80);
  const assistant = line(args.assistant, 80);
  const text = args.message.trim().slice(0, FEEDBACK_MAX_MESSAGE);
  const facts = [
    `Kind: ${kind}`,
    tool && `Tool: ${tool}`,
    assistant && `Assistant: ${assistant}`,
    `MCP server: ${server.version} (${server.hosted ? 'hosted' : 'local'})`,
  ].filter(Boolean);
  return {
    subject: tool ? `${kind}: ${tool}` : kind,
    message: `${facts.join('\n')}\n\n${text}`,
    tool,
    text,
  };
}

/** The SDK has no feedback method: post with the webhooks resource's authenticated client, as events.ts does. */
async function postFeedback(client: TimesheetClient, email: FeedbackEmail): Promise<void> {
  const http = (client.webhooks as unknown as { http: { post(path: string, data?: unknown): Promise<unknown> } }).http;
  await http.post('/v1/email/feedback/mcp', { subject: email.subject, message: email.message });
}

/**
 * feedback_send: emails the user's feedback about the connector to Timesheet support. A feedback
 * that could not be sent names the support address, so the user still has a way to say it.
 */
export async function handleFeedbackSend(client: TimesheetClient, args: any, server: { version: string; hosted: boolean }) {
  if (typeof args?.message !== 'string' || !args.message.trim()) {
    return { content: [{ type: 'text', text: 'feedback_send needs a message that says what happened.' }], isError: true };
  }

  const feedback = feedbackEmail(args, server);
  try {
    await postFeedback(client, feedback);
  } catch (error) {
    const status = error instanceof TimesheetApiError ? error.statusCode : undefined;
    const reason = status === 429
      ? "today's limit of 5 feedback messages is reached"
      : `the server answered with ${status ? `status ${status}` : 'an error'}`;
    return {
      content: [{ type: 'text', text: `The feedback was not sent: ${reason}. The user can write to ${SUPPORT_EMAIL} instead.` }],
      structuredContent: { success: false },
      isError: true,
    };
  }
  return formatRecordResultResponse(
    'Feedback sent to the Timesheet team. Support answers by email when it has questions.',
    'sent',
    { type: 'feedback', context: feedback.tool ? [feedback.tool] : [], text: feedback.text },
    { success: true }
  );
}
