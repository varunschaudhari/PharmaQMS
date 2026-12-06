// PLT-6: templated content for workflow-driven notifications. The rendered title/body is stored
// on the notification log entry AND used as the email subject/text — one source of wording.
// `recordType` is the readable type (e.g. "Document version"); `record` is the record's label
// (e.g. "SOP-QA-001 v1.0 — Gowning Procedure") or, when it has none, its id.
export interface NotificationContent {
  title: string;
  body: string;
}

export function taskAssignedContent(recordType: string, record: string, stepName: string): NotificationContent {
  return {
    title: `Approval task: ${recordType} ${record}`,
    body: `${recordType} ${record} is awaiting your action at step "${stepName}".`,
  };
}

export function approvedContent(recordType: string, record: string, actorFullName: string): NotificationContent {
  return {
    title: `Approved: ${recordType} ${record}`,
    body: `${recordType} ${record} completed its approval workflow. Final approval by ${actorFullName}.`,
  };
}

export function rejectedContent(
  recordType: string,
  record: string,
  actorFullName: string,
  comment: string | null,
): NotificationContent {
  return {
    title: `Rejected: ${recordType} ${record}`,
    body:
      `${recordType} ${record} was rejected by ${actorFullName}.` +
      (comment ? ` Reason: ${comment}` : ''),
  };
}
