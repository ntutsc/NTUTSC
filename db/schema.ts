import { sqliteTable, text, integer, primaryKey, unique, uniqueIndex, index } from 'drizzle-orm/sqlite-core';
import {sql} from 'drizzle-orm';

export const googleOauthStates = sqliteTable('google_oauth_states', {
  id: text('id').primaryKey(), userId: text('user_id').notNull(),
  stateHash: text('state_hash').notNull().unique(), nonceHash: text('nonce_hash').notNull(),
  verifierCiphertext: text('verifier_ciphertext').notNull(), expiresAt: integer('expires_at').notNull(), createdAt: integer('created_at').notNull(),
});
export const googleConnections = sqliteTable('google_connections', {
  id: text('id').primaryKey(), userId: text('user_id').notNull(), account: text('account').notNull(),
  accessTokenCiphertext: text('access_token_ciphertext').notNull(), refreshTokenCiphertext: text('refresh_token_ciphertext'),
  expiresAt: integer('expires_at').notNull(), scopes: text('scopes').notNull(), status: text('status').notNull().default('connected'),
  createdAt: integer('created_at').notNull(), updatedAt: integer('updated_at').notNull(),
});
export const meetingDispatchJobs = sqliteTable('meeting_dispatch_jobs', {
  ownerId: text('owner_id').notNull(), fingerprint: text('fingerprint').notNull(), status: text('status').notNull(),
  planJson: text('plan_json'), filesJson: text('files_json'), folderId: text('folder_id'), rootFolderId: text('root_folder_id'),
  folderUrl: text('folder_url'), messageId: text('message_id'), errorCode: text('error_code'), lockToken: text('lock_token'),
  lockUntil: integer('lock_until'), createdAt: integer('created_at'), updatedAt: integer('updated_at'), sentAt: integer('sent_at'),
}, table => [primaryKey({ columns: [table.ownerId, table.fingerprint] })]);
export const googleDispatchRoots = sqliteTable('google_dispatch_roots', {
  ownerId: text('owner_id').primaryKey(), folderId: text('folder_id').notNull(), createdAt: integer('created_at').notNull(),
});
export const meetingArchiveFolders = sqliteTable('meeting_archive_folders', {
  ownerId: text('owner_id').notNull(), meetingKey: text('meeting_key').notNull(), folderId: text('folder_id').notNull(), createdAt: integer('created_at').notNull(),
}, table => [primaryKey({ columns: [table.ownerId, table.meetingKey] })]);
export const meetingRegistrySources = sqliteTable('meeting_registry_sources', {
  ownerId: text('owner_id').notNull(), sourceId: text('source_id').notNull(), spreadsheetId: text('spreadsheet_id').notNull(), createdAt: integer('created_at').notNull(),
}, table => [primaryKey({ columns: [table.ownerId, table.sourceId] })]);
export const meetingNumberReservations = sqliteTable('meeting_number_reservations', {
  ownerId: text('owner_id').notNull(), sourceId: text('source_id').notNull(), idempotencyKey: text('idempotency_key').notNull(), requestJson: text('request_json').notNull(),
  reference: text('reference').notNull(), status: text('status').notNull(), rowJson: text('row_json'), createdAt: integer('created_at').notNull(), updatedAt: integer('updated_at').notNull(),
}, table => [primaryKey({ columns: [table.ownerId, table.sourceId, table.idempotencyKey] }), unique('meeting_number_reservation_reference_unique').on(table.ownerId, table.sourceId, table.reference)]);
export const meetingRegistryLocks = sqliteTable('meeting_registry_locks', {
  ownerId: text('owner_id').notNull(), sourceId: text('source_id').notNull(), lockToken: text('lock_token').notNull(), lockUntil: integer('lock_until').notNull(),
}, table => [primaryKey({ columns: [table.ownerId, table.sourceId] })]);


export const workspace=sqliteTable('workspace',{id:text('id').primaryKey(),revision:integer('revision').notNull(),data:text('data').notNull()});
export const documents=sqliteTable('documents',{id:text('id').primaryKey(),revision:integer('revision').notNull(),data:text('data').notNull(),updatedAt:text('updated_at').notNull()});
export const numbers=sqliteTable('document_numbers',{seq:integer('seq').primaryKey({autoIncrement:true}),docId:text('doc_id').notNull().unique()});

export const reports=sqliteTable('reports',{id:text('id').primaryKey(),owner:text('owner').notNull(),data:text('data').notNull(),updated:text('updated').notNull()});
export const reportSessions=sqliteTable('report_sessions',{id:text('id').primaryKey(),data:text('data').notNull()});
export const reportFiles=sqliteTable('report_files',{id:text('id').primaryKey(),owner:text('owner').notNull(),objectKey:text('object_key').notNull(),name:text('name').notNull(),mime:text('mime').notNull(),size:text('size').notNull(),created:text('created').notNull()});
export const reportAccess=sqliteTable('report_access',{email:text('email').primaryKey(),name:text('name').notNull(),state:text('state').notNull(),grantedBy:text('granted_by').notNull(),updated:text('updated').notNull()});
export const representativeContacts=sqliteTable('representative_contacts',{email:text('email').primaryKey(),revision:integer('revision').notNull().default(1),data:text('data').notNull(),updated:text('updated').notNull()});
export const meetingDispatchSchedules=sqliteTable('meeting_dispatch_schedules',{
 id:text('id').primaryKey(),ownerId:text('owner_id').notNull(),ownerEmail:text('owner_email').notNull(),fingerprint:text('fingerprint').notNull(),scheduledAt:integer('scheduled_at').notNull(),status:text('status').notNull(),revision:integer('revision').notNull().default(1),manifestJson:text('manifest_json').notNull(),filesJson:text('files_json').notNull(),createdAt:integer('created_at').notNull(),updatedAt:integer('updated_at').notNull(),startedAt:integer('started_at'),sentAt:integer('sent_at'),errorCode:text('error_code'),messageId:text('message_id')
},table=>[uniqueIndex('scheduled_mail_active_fingerprint').on(table.ownerId,table.fingerprint).where(sql`${table.status} IN ('queued','processing')`),index('scheduled_mail_due').on(table.ownerId,table.status,table.scheduledAt)]);
export const meetingScheduleRunner=sqliteTable('meeting_schedule_runner',{ownerId:text('owner_id').primaryKey(),lastTick:integer('last_tick').notNull()});
export const councilMeetings=sqliteTable('council_meetings',{id:text('id').primaryKey(),meetingKey:text('meeting_key').notNull().unique(),owner:text('owner').notNull(),revision:integer('revision').notNull().default(1),data:text('data').notNull(),publicData:text('public_data'),attendanceData:text('attendance_data'),createdAt:text('created_at').notNull(),updatedAt:text('updated_at').notNull()});
export const councilMeetingFiles=sqliteTable('council_meeting_files',{id:text('id').primaryKey(),meetingId:text('meeting_id').notNull().references(()=>councilMeetings.id),objectKey:text('object_key').notNull().unique(),name:text('name').notNull(),mime:text('mime').notNull(),size:integer('size').notNull(),sha256:text('sha256').notNull(),createdAt:text('created_at').notNull()},t=>[index('council_meeting_files_parent').on(t.meetingId)]);
