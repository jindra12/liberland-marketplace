/** Counted per account. A person working through a page of bad listings stays far below it. */
export const REPORT_QUOTA = {
  action: 'create-report',
  points: 60,
  durationSeconds: 3600,
}

/** Mails to each administrator per kind of record, before one follow-up covers the rest of the hour. */
export const MODERATION_MAILS_PER_WINDOW = 10
export const MODERATION_MAIL_WINDOW_SECONDS = 3600

/** One request covers everything a person can ask for, so this leaves ample room for corrections. */
export const INFORMATION_REQUEST_QUOTA = {
  action: 'create-information-request',
  points: 10,
  durationSeconds: 86_400,
}
