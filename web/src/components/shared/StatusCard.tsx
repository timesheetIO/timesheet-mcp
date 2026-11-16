/**
 * StatusCard - what a widget shows in place of its data: the tool call failed, or the host
 * cancelled it. Every widget uses it, so they all fail the same way.
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { type ToolFailure, useToolMeta } from '../../hooks';
import { classNames } from '../../utils/lib';
import Card from './Card';

interface StatusCardProps {
  status: ToolFailure;
  /** A more specific message than the default for the status */
  message?: string;
}

/** UI-only _meta key of an error result that is no failure (mcp-app-helpers.ts on the server) */
const NOTICE_META_KEY = 'timesheet/notice';

export default function StatusCard({ status, message }: StatusCardProps) {
  const { t } = useTranslation();
  // The tool did nothing because the project it was given is not settled yet: the assistant asks
  // the user, so the card says that calmly.
  const projectUnclear = useToolMeta<string>(NOTICE_META_KEY) === 'project' && status === 'error' && !message;
  const failed = status === 'error' && !projectUnclear;
  const fallback = projectUnclear ? t('common.projectUnclear') : failed ? t('common.failed') : t('common.cancelled');

  return (
    <Card tone="plain" className="p-4">
      <p
        className={classNames('m-0 text-body-small', failed ? 'text-accent-danger' : 'text-secondary')}
        role={failed ? 'alert' : 'status'}
      >
        {message ?? fallback}
      </p>
    </Card>
  );
}
