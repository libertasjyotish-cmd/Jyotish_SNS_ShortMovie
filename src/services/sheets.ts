import { google, sheets_v4 } from 'googleapis';
import { relocateRows } from '@/lib/archive';
import { requireEnv } from '@/lib/env';
import { getGoogleCredentials } from '@/lib/google-credentials';
import { Language } from '@/lib/languages';
import { parsePostRetry, PostRetryState } from '@/lib/post-retry';

export { LANGUAGES } from '@/lib/languages';
export type { Language } from '@/lib/languages';
export type Platform = 'YouTube' | 'TikTok' | 'Instagram' | 'Threads' | 'Facebook';
export type TargetType = 'All_Signs' | 'Zodiac_Sign' | 'Theme' | 'Promo';
export type ScriptStatus = 'Pending' | 'Script_Done' | 'Error';
export type RenderStatus = 'Pending' | 'Rendering' | 'Rendered' | 'Error';
export type PostStatus = 'Pending' | 'Posted' | 'Error' | 'Hold';
export type Pattern = '30s' | '65s';

/** Rows still waiting to be posted; Hold and Posted rows never need a render again. */
export function isOpenPost(status: string | undefined): boolean {
  return ['Pending', 'Error'].includes(status || 'Pending');
}

export interface Channel {
  channel_id: string;
  platform: Platform;
  lang_code: Language;
  account_handle: string;
  youtube_refresh_token?: string;
  /** Per-language OAuth client, so each language gets its own YouTube API quota. */
  youtube_client_id?: string;
  youtube_client_secret?: string;
  /** Playlist that collects the weekly sign readings of this channel. */
  youtube_playlist_weekly?: string;
  /** Playlist that collects the evergreen theme videos of this channel. */
  youtube_playlist_theme?: string;
  tiktok_access_token?: string;
  tiktok_refresh_token?: string;
  /** ISO timestamp at which `tiktok_access_token` expires. */
  tiktok_token_expires_at?: string;
  ig_access_token?: string;
  ig_user_id?: string;
  threads_access_token?: string;
  threads_user_id?: string;
  /** ISO timestamp at which `threads_access_token` expires (60 days, refreshable). */
  threads_token_expires_at?: string;
  fb_page_id?: string;
  /** Page access token; it does not expire while the page token's user token stays valid. */
  fb_page_access_token?: string;
  creatomate_template_30s: string;
  creatomate_template_65s: string;
  /**
   * ISO timestamp before which this channel is skipped while its credentials stay in place,
   * used to hold a profile back after a suspension without losing its connection.
   */
  posting_paused_until?: string;
}

export interface ContentQueue {
  task_id: string;
  week_id: string;
  day_of_week: string;
  lang_code: Language;
  target_type: TargetType;
  zodiac_sign?: string;
  /** Set on `Theme` and `Promo` tasks; points at a row of `Evergreen_Scripts`. */
  theme_id?: string;
  script_status: ScriptStatus;
  /** How many times generation has been handed this task; blank before the first try. */
  script_attempts: number;
  render_status_30s: RenderStatus;
  render_status_65s: RenderStatus;
  /** ISO timestamp the current render was handed to the renderer; blank before the first try. */
  render_started_at_30s?: string;
  render_started_at_65s?: string;
  render_attempts_30s: number;
  render_attempts_65s: number;
  post_status: PostStatus;
  scheduled_post_time: string;
  /** Platforms this task already went live on; a retry skips them. */
  posted_refs?: PostedRef[];
  /** When the task went live on every platform; counts toward the channel's daily cap. */
  posted_at?: string;
  /** Platform and message of the last failed post, so a stuck row explains itself. */
  post_error?: string;
  /** Per-platform failure counts; a platform is given up on after a few failures. */
  post_retry?: PostRetryState;
  /** Containers still transcoding; a later run publishes them instead of re-uploading. */
  container_ids?: Partial<Record<Platform, string>>;
}

/** A live post, kept so the reading can be taken down once its week is over. */
export interface PostedRef {
  platform: Platform;
  post_id: string;
  /** Set once the post is private or deleted, so a later run skips it. */
  retired?: boolean;
  /** When the last attempt to take it down failed; such posts wait behind untried ones. */
  retire_failed_at?: string;
}

/** A posted sign reading with the references needed to retire it. */
export interface ExpirablePost {
  task: ContentQueue;
  refs: PostedRef[];
}

const POSTED_REFS_COLUMN = 'posted_refs';
const POSTED_AT_COLUMN = 'posted_at';
const POST_ERROR_COLUMN = 'post_error';
const POST_CLAIM_COLUMN = 'post_claim';
const POST_RETRY_COLUMN = 'post_retry';
const BACKGROUND_URL_COLUMN = 'background_url';
const COVER_URL_COLUMN = 'cover_url';
const COVER_WIDE_URL_COLUMN = 'cover_wide_url';
const COVER_ATTEMPTS_COLUMN = 'cover_attempts';
const SCRIPT_ATTEMPTS_COLUMN = 'script_attempts';
const EXPIRED_AT_COLUMN = 'expired_at';
/** Platforms that take the video asynchronously, and where their pending container is kept. */
const CONTAINER_COLUMNS = {
  Instagram: 'ig_container_id',
  Threads: 'threads_container_id',
  Facebook: 'fb_video_id',
} as const;

export type ContainerPlatform = keyof typeof CONTAINER_COLUMNS;

/** Per-pattern column names of `Content_Queue`, so callers never build them by hand. */
export const RENDER_COLUMNS: Record<
  Pattern,
  { status: string; startedAt: string; attempts: string }
> = {
  '30s': {
    status: 'render_status_30s',
    startedAt: 'render_started_at_30s',
    attempts: 'render_attempts_30s',
  },
  '65s': {
    status: 'render_status_65s',
    startedAt: 'render_started_at_65s',
    attempts: 'render_attempts_65s',
  },
};

export interface ScriptOutput {
  task_id: string;
  week_id: string;
  lang_code: Language;
  zodiac_sign?: string;
  transit_reference: string;
  script_30s_json: string;
  script_65s_json: string;
  hashtags: string;
  created_at: string;
}

export interface RenderOutput {
  task_id: string;
  creatomate_render_id_30s?: string;
  video_url_30s?: string;
  creatomate_render_id_65s?: string;
  video_url_65s?: string;
  duration_30s?: number;
  duration_65s?: number;
  rendered_at?: string;
  /** Background asset the video was built on, kept so the cover is drawn on the same artwork. */
  background_url?: string;
  /** 9:16 cover drawn after the render, so posting never waits on the renderer. */
  cover_url?: string;
  /** 16:9 shape of the same cover, for YouTube. */
  cover_wide_url?: string;
  /** Cover drawings started, so a cover that keeps failing stops costing renderer time. */
  cover_attempts?: number;
}

/** One video waiting to go out, or gone out, as an Instagram or Facebook Story. */
export interface StoryItem {
  story_id: string;
  lang_code: Language;
  platform: 'Instagram' | 'Facebook';
  video_url: string;
  post_after: string;
  /** Instagram container or Facebook video handed the video, published once it is ready. */
  container_id?: string;
  status: 'Pending' | 'Posted' | 'Failed';
  media_id?: string;
  attempts: number;
  note?: string;
}

const STORY_COLUMNS = [
  'story_id',
  'lang_code',
  'platform',
  'video_url',
  'post_after',
  'container_id',
  'status',
  'media_id',
  'attempts',
  'note',
  'updated_at',
];

export interface ThreadsNewsletterLogEntry {
  issue_id: string;
  lang_code: Language;
  status: 'Posted' | 'Failed';
  attempts: number;
  post_id?: string;
  reply_id?: string;
  error?: string;
  updated_at?: string;
}

const THREADS_NEWSLETTER_LOG_COLUMNS = [
  'issue_id',
  'lang_code',
  'status',
  'attempts',
  'post_id',
  'reply_id',
  'error',
  'updated_at',
];

export interface BackgroundAsset {
  asset_id: string;
  video_url: string;
  /** Optional filters; an empty cell means "matches anything". */
  lang_code?: Language;
  day_of_week?: string;
  pattern?: Pattern;
  /** Assets that look alike share a group, so the rotation can keep them apart. */
  visual_group?: string;
  /** Mean luminance (0-255) of the clip, so the rotation can keep dark ones apart. */
  brightness?: number;
  /** Time of day the clip shows (`TIMES_OF_DAY`); each posting slot of a day takes its own. */
  time_of_day?: string;
  enabled: boolean;
}

/** A fixed theme script, written once and rotated across weeks. */
export interface EvergreenScript {
  script_id: string;
  /** Day of week the theme belongs to, e.g. `Mon`. */
  day_of_week: string;
  lang_code: Language;
  hook: string;
  body: string;
  cta: string;
  hashtags: string;
  enabled: boolean;
  /** `week_id` this script was last scheduled for; blank when never used. */
  last_used_week: string;
  /**
   * Set on copy that is tied to a dated event: the script runs in that week only and stays
   * out of the rotation the rest of the year. Blank on evergreen copy.
   */
  week_id: string;
}

export interface WeeklyTransit {
  week_id: string;
  transit_data: string;
}

export const SHEET_NAMES = {
  channels: 'Channels',
  contentQueue: 'Content_Queue',
  scriptOutputs: 'Script_Outputs',
  renderOutputs: 'Render_Outputs',
  weeklyTransits: 'Weekly_Transits',
  backgroundAssets: 'Background_Assets',
  evergreenScripts: 'Evergreen_Scripts',
  stories: 'Stories',
  threadsNewsletterLog: 'Threads_Newsletter_Log',
  xNewsletterLog: 'X_Newsletter_Log',
  threadsInteractiveLog: 'Threads_Interactive_Log',
  xInteractiveLog: 'X_Interactive_Log',
  xAccounts: 'X_Accounts',
} as const;

export interface XAccountRecord {
  lang_code: 'ja' | 'en';
  x_user_id?: string;
  username?: string;
  access_token?: string;
  refresh_token?: string;
  expires_at?: string;
  oauth_state?: string;
  code_verifier?: string;
  updated_at?: string;
}

const X_ACCOUNTS_COLUMNS = [
  'lang_code',
  'x_user_id',
  'username',
  'access_token',
  'refresh_token',
  'expires_at',
  'oauth_state',
  'code_verifier',
  'updated_at',
];

export type SheetName = (typeof SHEET_NAMES)[keyof typeof SHEET_NAMES];

/** Columns that identify a row in the sheets whose old rows are archived (deleted). */
const ROW_KEYS: Partial<Record<SheetName, string[]>> = {
  [SHEET_NAMES.contentQueue]: ['task_id'],
  [SHEET_NAMES.scriptOutputs]: ['task_id'],
  [SHEET_NAMES.renderOutputs]: ['task_id'],
  [SHEET_NAMES.stories]: ['story_id', 'platform'],
};

function rowKey(sheet: SheetName, values: Record<string, string>): string {
  const columns = ROW_KEYS[sheet] ?? [];
  if (!columns.some((column) => values[column])) return '';
  return columns.map((column) => values[column] ?? '').join('/');
}

export const THREADS_OAUTH_STATE_COLUMN = 'threads_oauth_state';
export const FACEBOOK_OAUTH_STATE_COLUMN = 'fb_oauth_state';

/** A sheet row keyed by header name, plus its 1-based row number in the sheet. */
interface SheetRow {
  rowNumber: number;
  values: Record<string, string>;
}

interface SheetTable {
  headers: string[];
  rows: SheetRow[];
}

function columnLetter(index: number): string {
  let letter = '';
  let n = index + 1;
  while (n > 0) {
    const remainder = (n - 1) % 26;
    letter = String.fromCharCode(65 + remainder) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

/**
 * Sheets allows 60 reads and 60 writes per minute per user; a burst across concurrent crons or
 * callbacks can exceed either limit, so both reads and writes back off across the 60s window.
 */
async function withQuotaRetry<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (attempt >= 3 || !/quota|rate limit|429/i.test(message)) throw error;
      const jitter = Math.floor(Math.random() * 3_000);
      await new Promise((resolve) => setTimeout(resolve, attempt * 20_000 + jitter));
    }
  }
}

function toNumber(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parsePostedRefs(value: string | undefined): PostedRef[] | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value) as PostedRef[];
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export class GoogleSheetsService {
  private sheets: sheets_v4.Sheets;
  private spreadsheetId: string;
  private tableCache = new Map<SheetName, SheetTable>();
  private storiesSheetReady?: Promise<void>;
  private threadsNewsletterLogReady?: Promise<void>;
  private xNewsletterLogReady?: Promise<void>;
  private threadsInteractiveLogReady?: Promise<void>;
  private xInteractiveLogReady?: Promise<void>;
  private xAccountsReady?: Promise<void>;

  constructor() {
    const auth = new google.auth.GoogleAuth({
      credentials: getGoogleCredentials(),
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
    this.sheets = google.sheets({ version: 'v4', auth });
    this.spreadsheetId = requireEnv('GOOGLE_SHEETS_ID');
  }

  private async loadTable(sheet: SheetName): Promise<SheetTable> {
    const cached = this.tableCache.get(sheet);
    if (cached) return cached;

    const response = await withQuotaRetry(() =>
      this.sheets.spreadsheets.values.get({
        spreadsheetId: this.spreadsheetId,
        range: sheet,
        valueRenderOption: 'UNFORMATTED_VALUE',
      }),
    );

    const values = (response.data.values || []) as unknown[][];
    if (values.length === 0) {
      throw new Error(`Sheet "${sheet}" is empty: a header row is required`);
    }

    const headers = values[0].map((header) => String(header ?? '').trim());
    const rows: SheetRow[] = values.slice(1).map((rawRow, index) => {
      const record: Record<string, string> = {};
      headers.forEach((header, columnIndex) => {
        const cell = rawRow[columnIndex];
        record[header] = cell === undefined || cell === null ? '' : String(cell);
      });
      return { rowNumber: index + 2, values: record };
    });

    const table = { headers, rows };
    this.tableCache.set(sheet, table);
    return table;
  }

  private invalidate(sheet: SheetName): void {
    this.tableCache.delete(sheet);
  }

  /**
   * Grows the sheet grid so it can hold `columnCount` columns. Sheets rejects writes past the
   * grid, so new headers need the grid widened before they can be written.
   */
  private async ensureGridWidth(sheet: SheetName, columnCount: number): Promise<void> {
    const metadata = await withQuotaRetry(() =>
      this.sheets.spreadsheets.get({
        spreadsheetId: this.spreadsheetId,
        fields: 'sheets(properties(sheetId,title,gridProperties(columnCount)))',
      }),
    );
    const properties = metadata.data.sheets?.find(
      (candidate) => candidate.properties?.title === sheet,
    )?.properties;
    if (properties?.sheetId === undefined || properties.sheetId === null) {
      throw new Error(`Sheet "${sheet}" not found in spreadsheet`);
    }
    const sheetId = properties.sheetId;
    const current = properties.gridProperties?.columnCount ?? 0;
    if (current >= columnCount) return;

    await withQuotaRetry(() =>
      this.sheets.spreadsheets.batchUpdate({
        spreadsheetId: this.spreadsheetId,
        requestBody: {
          requests: [
            {
              appendDimension: {
                sheetId,
                dimension: 'COLUMNS',
                length: columnCount - current,
              },
            },
          ],
        },
      }),
    );
  }

  /** Appends any header the code expects but the sheet does not have yet. */
  private async ensureColumns(sheet: SheetName, columns: string[]): Promise<void> {
    const { headers } = await this.loadTable(sheet);
    const missing = columns.filter((column) => !headers.includes(column));
    if (missing.length === 0) return;

    await this.ensureGridWidth(sheet, headers.length + missing.length);
    await withQuotaRetry(() =>
      this.sheets.spreadsheets.values.update({
        spreadsheetId: this.spreadsheetId,
        range: `${sheet}!${columnLetter(headers.length)}1:${columnLetter(
          headers.length + missing.length - 1,
        )}1`,
        valueInputOption: 'RAW',
        requestBody: { values: [missing] },
      }),
    );
    this.invalidate(sheet);
  }

  private async appendRow(sheet: SheetName, record: Record<string, string>): Promise<void> {
    await this.appendRows(sheet, [record]);
  }

  /** Appends several rows to one sheet with a single write request. */
  private async appendRows(sheet: SheetName, records: Record<string, string>[]): Promise<void> {
    if (records.length === 0) return;

    const { headers } = await this.loadTable(sheet);
    await withQuotaRetry(() =>
      this.sheets.spreadsheets.values.append({
        spreadsheetId: this.spreadsheetId,
        range: `${sheet}!A:${columnLetter(headers.length - 1)}`,
        valueInputOption: 'RAW',
        insertDataOption: 'INSERT_ROWS',
        requestBody: {
          values: records.map((record) => headers.map((header) => record[header] ?? '')),
        },
      }),
    );
    this.invalidate(sheet);
  }

  /** Writes only the given columns of an existing row, leaving the rest untouched. */
  private async patchRow(
    sheet: SheetName,
    rowNumber: number,
    patch: Record<string, string>,
  ): Promise<void> {
    await this.patchRows(sheet, [{ rowNumber, patch }]);
  }

  /** Patches several rows of one sheet with a single write request. */
  private async patchRows(
    sheet: SheetName,
    patches: { rowNumber: number; patch: Record<string, string> }[],
  ): Promise<void> {
    if (patches.length === 0) return;
    const table = await this.loadTable(sheet);
    const { headers } = table;
    const rowNumbers = ROW_KEYS[sheet]
      ? relocateRows(
          table.rows.map((row) => ({ rowNumber: row.rowNumber, key: rowKey(sheet, row.values) })),
          await this.readRowKeys(sheet, headers),
          patches.map(({ rowNumber }) => rowNumber),
        )
      : patches.map(({ rowNumber }) => rowNumber);
    const data = patches.flatMap(({ patch }, index) =>
      Object.entries(patch).map(([header, value]) => {
        const columnIndex = headers.indexOf(header);
        if (columnIndex === -1) {
          throw new Error(`Column "${header}" not found in sheet "${sheet}"`);
        }
        return {
          range: `${sheet}!${columnLetter(columnIndex)}${rowNumbers[index]}`,
          values: [[value]],
        };
      }),
    );

    if (data.length === 0) return;

    await withQuotaRetry(() =>
      this.sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: this.spreadsheetId,
        requestBody: { valueInputOption: 'RAW', data },
      }),
    );

    // Keep the cached table in sync when no rows shifted so loops of writes do not reload the sheet.
    const shifted = patches.some(({ rowNumber }, index) => rowNumbers[index] !== rowNumber);
    if (shifted) {
      this.invalidate(sheet);
      return;
    }
    const rowByNumber = new Map(table.rows.map((row) => [row.rowNumber, row]));
    for (const { rowNumber, patch } of patches) {
      const target = rowByNumber.get(rowNumber);
      if (!target) {
        this.invalidate(sheet);
        return;
      }
      for (const [header, value] of Object.entries(patch)) {
        target.values[header] = value;
      }
    }
  }

  /** The key of every row as it is in the sheet now, indexed by row number - 1. */
  private async readRowKeys(sheet: SheetName, headers: string[]): Promise<string[]> {
    const columns = ROW_KEYS[sheet] ?? [];
    const ranges = columns.map((column) => {
      const index = headers.indexOf(column);
      if (index === -1) throw new Error(`Column "${column}" not found in sheet "${sheet}"`);
      return `${sheet}!${columnLetter(index)}:${columnLetter(index)}`;
    });
    const response = await withQuotaRetry(() =>
      this.sheets.spreadsheets.values.batchGet({
        spreadsheetId: this.spreadsheetId,
        ranges,
        valueRenderOption: 'UNFORMATTED_VALUE',
      }),
    );
    const cells = (response.data.valueRanges ?? []).map((range) =>
      (range.values ?? []).map((row) => String(row?.[0] ?? '')),
    );
    const length = Math.max(0, ...cells.map((column) => column.length));
    return Array.from({ length }, (_, index) => {
      const values = Object.fromEntries(columns.map((column, i) => [column, cells[i][index] ?? '']));
      return rowKey(sheet, values);
    });
  }

  /** Every row of a sheet whose old rows are archived, read fresh. */
  async getArchivableRows(
    sheet: SheetName,
  ): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
    if (!ROW_KEYS[sheet]) throw new Error(`Sheet "${sheet}" is not archivable`);
    if (sheet === SHEET_NAMES.stories) await this.ensureStoriesSheet();
    this.invalidate(sheet);
    const { headers, rows } = await this.loadTable(sheet);
    return { headers, rows: rows.map((row) => row.values) };
  }

  /** Deletes every row whose key is in `keys` and returns how many went. */
  async deleteRowsByKey(sheet: SheetName, keys: Set<string>): Promise<number> {
    if (keys.size === 0) return 0;
    const { headers } = await this.loadTable(sheet);
    const metadata = await withQuotaRetry(() =>
      this.sheets.spreadsheets.get({
        spreadsheetId: this.spreadsheetId,
        fields: 'sheets(properties(sheetId,title))',
      }),
    );
    const sheetId = metadata.data.sheets?.find((c) => c.properties?.title === sheet)?.properties
      ?.sheetId;
    if (sheetId === undefined || sheetId === null) throw new Error(`Sheet "${sheet}" not found`);

    // Row numbers are taken right before the delete, so rows appended meanwhile are not hit.
    const freshKeys = await this.readRowKeys(sheet, headers);
    const rowNumbers: number[] = [];
    freshKeys.forEach((key, index) => {
      if (index > 0 && key && keys.has(key)) rowNumbers.push(index + 1);
    });
    if (rowNumbers.length === 0) return 0;

    const spans: { start: number; end: number }[] = [];
    for (const rowNumber of rowNumbers) {
      const last = spans[spans.length - 1];
      if (last && last.end + 1 === rowNumber) last.end = rowNumber;
      else spans.push({ start: rowNumber, end: rowNumber });
    }
    // Bottom first, so deleting one span does not move the ones still to go.
    const requests = spans.reverse().map(({ start, end }) => ({
      deleteDimension: {
        range: { sheetId, dimension: 'ROWS', startIndex: start - 1, endIndex: end },
      },
    }));
    await withQuotaRetry(() =>
      this.sheets.spreadsheets.batchUpdate({
        spreadsheetId: this.spreadsheetId,
        requestBody: { requests },
      }),
    );
    this.invalidate(sheet);
    return rowNumbers.length;
  }

  /** Updates the row whose `task_id` matches, or appends a new one. */
  private async upsertByTaskId(
    sheet: SheetName,
    taskId: string,
    record: Record<string, string>,
  ): Promise<void> {
    const { rows } = await this.loadTable(sheet);
    const existing = rows.find((row) => row.values.task_id === taskId);
    if (existing) {
      await this.patchRow(sheet, existing.rowNumber, record);
      return;
    }
    await this.appendRow(sheet, { task_id: taskId, ...record });
  }

  private async findQueueRow(taskId: string): Promise<SheetRow> {
    const { rows } = await this.loadTable(SHEET_NAMES.contentQueue);
    const matches = rows.filter((candidate) => candidate.values.task_id === taskId);
    // Retired duplicates of a task keep the same task_id, so a status written to the first
    // match lands on a row nothing reads and the live slot stays Pending for ever.
    const row =
      matches.find((candidate) => (candidate.values.post_status || 'Pending') !== 'Hold') ??
      matches[0];
    if (!row) {
      throw new Error(`task_id "${taskId}" not found in ${SHEET_NAMES.contentQueue}`);
    }
    return row;
  }

  private static toContentQueue(values: Record<string, string>): ContentQueue {
    return {
      task_id: values.task_id,
      week_id: values.week_id,
      day_of_week: values.day_of_week,
      lang_code: values.lang_code as Language,
      target_type: values.target_type as TargetType,
      zodiac_sign: values.zodiac_sign || undefined,
      theme_id: values.theme_id || undefined,
      script_status: (values.script_status || 'Pending') as ScriptStatus,
      script_attempts: toNumber(values[SCRIPT_ATTEMPTS_COLUMN]) ?? 0,
      render_status_30s: (values.render_status_30s || 'Pending') as RenderStatus,
      render_status_65s: (values.render_status_65s || 'Pending') as RenderStatus,
      render_started_at_30s: values.render_started_at_30s || undefined,
      render_started_at_65s: values.render_started_at_65s || undefined,
      render_attempts_30s: toNumber(values.render_attempts_30s) ?? 0,
      render_attempts_65s: toNumber(values.render_attempts_65s) ?? 0,
      post_status: (values.post_status || 'Pending') as PostStatus,
      scheduled_post_time: values.scheduled_post_time,
      posted_refs: parsePostedRefs(values[POSTED_REFS_COLUMN]),
      posted_at: values[POSTED_AT_COLUMN] || undefined,
      post_error: values[POST_ERROR_COLUMN] || undefined,
      post_retry: parsePostRetry(values[POST_RETRY_COLUMN]),
      container_ids: {
        Instagram: values[CONTAINER_COLUMNS.Instagram] || undefined,
        Threads: values[CONTAINER_COLUMNS.Threads] || undefined,
        Facebook: values[CONTAINER_COLUMNS.Facebook] || undefined,
      },
    };
  }

  /** Background videos usable for a task; filters left blank in the sheet match anything. */
  async getBackgroundAssets(filter: {
    lang_code: Language;
    day_of_week?: string;
    pattern: Pattern;
  }): Promise<BackgroundAsset[]> {
    const { rows } = await this.loadTable(SHEET_NAMES.backgroundAssets);
    return rows
      .filter((row) => row.values.video_url)
      .map((row) => ({
        asset_id: row.values.asset_id,
        video_url: row.values.video_url,
        lang_code: (row.values.lang_code || undefined) as Language | undefined,
        day_of_week: row.values.day_of_week || undefined,
        pattern: (row.values.pattern || undefined) as Pattern | undefined,
        visual_group: row.values.visual_group || undefined,
        brightness: toNumber(row.values.brightness),
        time_of_day: row.values.time_of_day || undefined,
        enabled: (row.values.enabled || 'TRUE').toUpperCase() !== 'FALSE',
      }))
      .filter(
        (asset) =>
          asset.enabled &&
          (!asset.lang_code || asset.lang_code === filter.lang_code) &&
          (!asset.pattern || asset.pattern === filter.pattern) &&
          (!asset.day_of_week || !filter.day_of_week || asset.day_of_week === filter.day_of_week),
      );
  }

  /** Tags background assets with the time of day they show, adding the column if needed. */
  async setBackgroundTimesOfDay(times: Record<string, string>): Promise<void> {
    await this.ensureColumns(SHEET_NAMES.backgroundAssets, ['time_of_day']);
    const { rows } = await this.loadTable(SHEET_NAMES.backgroundAssets);
    await this.patchRows(
      SHEET_NAMES.backgroundAssets,
      rows
        .filter((row) => times[row.values.asset_id])
        .map((row) => ({ rowNumber: row.rowNumber, patch: { time_of_day: times[row.values.asset_id] } })),
    );
  }

  async getEvergreenScripts(lang_code: Language): Promise<EvergreenScript[]> {
    const { rows } = await this.loadTable(SHEET_NAMES.evergreenScripts);
    return rows
      .filter((row) => row.values.script_id && row.values.lang_code === lang_code)
      .map((row) => ({
        script_id: row.values.script_id,
        day_of_week: row.values.day_of_week,
        lang_code: row.values.lang_code as Language,
        hook: row.values.hook,
        body: row.values.body,
        cta: row.values.cta,
        hashtags: row.values.hashtags,
        enabled: (row.values.enabled || 'TRUE').toUpperCase() !== 'FALSE',
        last_used_week: row.values.last_used_week || '',
        week_id: row.values.week_id || '',
      }))
      .filter((script) => script.enabled);
  }

  /** Appends scripts, skipping any `script_id` the sheet already holds for that language. */
  async addEvergreenScripts(scripts: EvergreenScript[]): Promise<EvergreenScript[]> {
    await this.ensureColumns(SHEET_NAMES.evergreenScripts, ['week_id']);
    const { rows } = await this.loadTable(SHEET_NAMES.evergreenScripts);
    const existing = new Set(
      rows.map((row) => `${row.values.script_id}/${row.values.lang_code}`),
    );
    const added = scripts.filter(
      (script) => !existing.has(`${script.script_id}/${script.lang_code}`),
    );
    await this.appendRows(
      SHEET_NAMES.evergreenScripts,
      added.map((script) => ({
        script_id: script.script_id,
        day_of_week: script.day_of_week,
        lang_code: script.lang_code,
        hook: script.hook,
        body: script.body,
        cta: script.cta,
        hashtags: script.hashtags,
        enabled: script.enabled ? 'TRUE' : 'FALSE',
        last_used_week: script.last_used_week,
        week_id: script.week_id,
      })),
    );
    return added;
  }

  async markEvergreenUsed(scriptId: string, lang_code: Language, weekId: string): Promise<void> {
    await this.markEvergreenUsedMany([{ scriptId, lang_code, weekId }]);
  }

  /** Stamps the week onto several evergreen scripts with a single write request. */
  async markEvergreenUsedMany(
    uses: { scriptId: string; lang_code: Language; weekId: string }[],
  ): Promise<void> {
    if (uses.length === 0) return;

    const { rows } = await this.loadTable(SHEET_NAMES.evergreenScripts);
    const patches = uses.map(({ scriptId, lang_code, weekId }) => {
      const row = rows.find(
        (candidate) =>
          candidate.values.script_id === scriptId && candidate.values.lang_code === lang_code,
      );
      if (!row) {
        throw new Error(
          `script_id "${scriptId}" (${lang_code}) not found in ${SHEET_NAMES.evergreenScripts}`,
        );
      }
      return { rowNumber: row.rowNumber, patch: { last_used_week: weekId } };
    });
    await this.patchRows(SHEET_NAMES.evergreenScripts, patches);
  }

  /** Replaces the opening line of evergreen scripts, leaving body and CTA untouched. */
  async updateEvergreenHooks(
    updates: { scriptId: string; lang_code: Language; hook: string }[],
  ): Promise<void> {
    if (updates.length === 0) return;

    const { rows } = await this.loadTable(SHEET_NAMES.evergreenScripts);
    const patches = updates.map(({ scriptId, lang_code, hook }) => {
      const row = rows.find(
        (candidate) =>
          candidate.values.script_id === scriptId && candidate.values.lang_code === lang_code,
      );
      if (!row) {
        throw new Error(
          `script_id "${scriptId}" (${lang_code}) not found in ${SHEET_NAMES.evergreenScripts}`,
        );
      }
      return { rowNumber: row.rowNumber, patch: { hook } };
    });
    await this.patchRows(SHEET_NAMES.evergreenScripts, patches);
  }

  /** Replaces the spoken text of evergreen scripts, keeping schedule and usage columns. */
  async updateEvergreenScripts(
    updates: {
      scriptId: string;
      lang_code: Language;
      hook: string;
      body: string;
      cta: string;
      hashtags?: string;
    }[],
  ): Promise<void> {
    if (updates.length === 0) return;

    const { rows } = await this.loadTable(SHEET_NAMES.evergreenScripts);
    const patches = updates.map(({ scriptId, lang_code, hook, body, cta, hashtags }) => {
      const row = rows.find(
        (candidate) =>
          candidate.values.script_id === scriptId && candidate.values.lang_code === lang_code,
      );
      if (!row) {
        throw new Error(
          `script_id "${scriptId}" (${lang_code}) not found in ${SHEET_NAMES.evergreenScripts}`,
        );
      }
      const patch: Record<string, string> = { hook, body, cta };
      if (hashtags !== undefined) patch.hashtags = hashtags;
      return { rowNumber: row.rowNumber, patch };
    });
    await this.patchRows(SHEET_NAMES.evergreenScripts, patches);
  }

  async getQueueTasks(weekId: string): Promise<ContentQueue[]> {
    const { rows } = await this.loadTable(SHEET_NAMES.contentQueue);
    return rows
      .filter((row) => row.values.task_id && row.values.week_id === weekId)
      .map((row) => GoogleSheetsService.toContentQueue(row.values));
  }

  async addQueueTask(task: ContentQueue): Promise<void> {
    await this.addQueueTasks([task]);
  }

  /** Appends several tasks with a single write request, so planning a whole week stays
   * inside the Sheets per-minute write quota. */
  async addQueueTasks(tasks: ContentQueue[]): Promise<void> {
    await this.appendRows(
      SHEET_NAMES.contentQueue,
      tasks.map((task) => GoogleSheetsService.toQueueRecord(task)),
    );
  }

  private static toQueueRecord(task: ContentQueue): Record<string, string> {
    return {
      task_id: task.task_id,
      week_id: task.week_id,
      day_of_week: task.day_of_week,
      lang_code: task.lang_code,
      target_type: task.target_type,
      zodiac_sign: task.zodiac_sign ?? '',
      theme_id: task.theme_id ?? '',
      script_status: task.script_status,
      render_status_30s: task.render_status_30s,
      render_status_65s: task.render_status_65s,
      post_status: task.post_status,
      scheduled_post_time: task.scheduled_post_time,
    };
  }

  async getWeeklyTransits(weekId: string): Promise<WeeklyTransit | null> {
    const { rows } = await this.loadTable(SHEET_NAMES.weeklyTransits);
    const row = rows.find((candidate) => candidate.values.week_id === weekId);
    if (!row) return null;
    return {
      week_id: row.values.week_id,
      transit_data: row.values.transit_data,
    };
  }

  async saveWeeklyTransits(transit: WeeklyTransit): Promise<void> {
    const { rows } = await this.loadTable(SHEET_NAMES.weeklyTransits);
    const row = rows.find((candidate) => candidate.values.week_id === transit.week_id);
    if (row) {
      await this.patchRow(SHEET_NAMES.weeklyTransits, row.rowNumber, {
        transit_data: transit.transit_data,
      });
      return;
    }
    await this.appendRow(SHEET_NAMES.weeklyTransits, {
      week_id: transit.week_id,
      transit_data: transit.transit_data,
    });
  }

  async getPendingScripts(): Promise<ContentQueue[]> {
    const { rows } = await this.loadTable(SHEET_NAMES.contentQueue);
    return rows
      .filter((row) => row.values.task_id && (row.values.script_status || 'Pending') === 'Pending')
      // Hold and Posted rows are never aired again; writing them only restarted the chain.
      .filter((row) => isOpenPost(row.values.post_status))
      .map((row) => GoogleSheetsService.toContentQueue(row.values));
  }

  async updateScriptStatus(taskId: string, status: ScriptStatus): Promise<void> {
    const row = await this.findQueueRow(taskId);
    await this.patchRow(SHEET_NAMES.contentQueue, row.rowNumber, {
      script_status: status,
    });
  }

  /**
   * Puts failed generations back in the queue in one request, counting the attempt so a task
   * that keeps failing is eventually left alone instead of being retried forever.
   */
  async requeueScripts(
    updates: { taskId: string; attempts: number }[],
    options: { resetRenderAttempts?: boolean } = {},
  ): Promise<void> {
    if (updates.length === 0) return;
    const cols = [SCRIPT_ATTEMPTS_COLUMN];
    if (options.resetRenderAttempts) cols.push('render_attempts_30s');
    await this.ensureColumns(SHEET_NAMES.contentQueue, cols);
    const patches = await Promise.all(
      updates.map(async ({ taskId, attempts }) => {
        const row = await this.findQueueRow(taskId);
        return {
          rowNumber: row.rowNumber,
          patch: {
            script_status: 'Pending',
            [SCRIPT_ATTEMPTS_COLUMN]: String(attempts),
            // The finished render still holds the previous text, so it is invalidated with the
            // script: leaving it `Rendered` lets a dispatch publish the old video while the new
            // script is being written.
            render_status_30s: 'Pending',
            ...(options.resetRenderAttempts ? { render_attempts_30s: '0' } : {}),
          },
        };
      }),
    );
    await this.patchRows(SHEET_NAMES.contentQueue, patches);
  }

  /** Moves the post time of several tasks in one request. */
  async rescheduleTasks(
    updates: { taskId: string; scheduledPostTime: string }[],
  ): Promise<void> {
    if (updates.length === 0) return;
    const patches = await Promise.all(
      updates.map(async ({ taskId, scheduledPostTime }) => {
        const row = await this.findQueueRow(taskId);
        return {
          rowNumber: row.rowNumber,
          patch: { scheduled_post_time: scheduledPostTime },
        };
      }),
    );
    await this.patchRows(SHEET_NAMES.contentQueue, patches);
  }

  async saveScriptOutput(output: ScriptOutput): Promise<void> {
    await this.upsertByTaskId(SHEET_NAMES.scriptOutputs, output.task_id, {
      week_id: output.week_id,
      lang_code: output.lang_code,
      zodiac_sign: output.zodiac_sign ?? '',
      transit_reference: output.transit_reference,
      script_30s_json: output.script_30s_json,
      script_65s_json: output.script_65s_json,
      hashtags: output.hashtags,
      created_at: output.created_at,
    });
  }

  async getScriptOutput(taskId: string): Promise<ScriptOutput | null> {
    const { rows } = await this.loadTable(SHEET_NAMES.scriptOutputs);
    const row = rows.find((candidate) => candidate.values.task_id === taskId);
    if (!row) return null;
    return {
      task_id: row.values.task_id,
      week_id: row.values.week_id,
      lang_code: row.values.lang_code as Language,
      zodiac_sign: row.values.zodiac_sign || undefined,
      transit_reference: row.values.transit_reference,
      script_30s_json: row.values.script_30s_json,
      script_65s_json: row.values.script_65s_json,
      hashtags: row.values.hashtags,
      created_at: row.values.created_at,
    };
  }

  async getScriptOutputsByWeek(weekId: string): Promise<ScriptOutput[]> {
    const { rows } = await this.loadTable(SHEET_NAMES.scriptOutputs);
    return rows
      .filter((row) => row.values.task_id && row.values.week_id === weekId)
      .map((row) => ({
        task_id: row.values.task_id,
        week_id: row.values.week_id,
        lang_code: row.values.lang_code as Language,
        zodiac_sign: row.values.zodiac_sign || undefined,
        transit_reference: row.values.transit_reference,
        script_30s_json: row.values.script_30s_json,
        script_65s_json: row.values.script_65s_json,
        hashtags: row.values.hashtags,
        created_at: row.values.created_at,
      }));
  }

  async getPendingRenders(patterns: Pattern[] = ['30s', '65s']): Promise<ContentQueue[]> {
    const { rows } = await this.loadTable(SHEET_NAMES.contentQueue);
    return rows
      .filter((row) => row.values.task_id && row.values.script_status === 'Script_Done')
      // A Hold or Posted row needs no video. Its retired duplicate shares the task_id, so the
      // callback writes `Rendered` to the live row and the retired one was rendered for ever.
      .filter((row) => isOpenPost(row.values.post_status))
      .filter((row) =>
        patterns.some(
          (pattern) => (row.values[RENDER_COLUMNS[pattern].status] || 'Pending') === 'Pending',
        ),
      )
      .map((row) => GoogleSheetsService.toContentQueue(row.values));
  }

  /** How many renders the renderer is believed to be working on right now. */
  async countRunningRenders(): Promise<number> {
    const { rows } = await this.loadTable(SHEET_NAMES.contentQueue);
    return rows.filter((row) => isOpenPost(row.values.post_status)).reduce(
      (total, row) =>
        total +
        (row.values.render_status_30s === 'Rendering' ? 1 : 0) +
        (row.values.render_status_65s === 'Rendering' ? 1 : 0),
      0,
    );
  }

  async updateRenderStatus(taskId: string, pattern: Pattern, status: RenderStatus): Promise<void> {
    const row = await this.findQueueRow(taskId);
    await this.patchRow(SHEET_NAMES.contentQueue, row.rowNumber, {
      [RENDER_COLUMNS[pattern].status]: status,
    });
  }

  /**
   * Writes every status in one request. The Sheets API allows 60 writes per minute, which a
   * per-row loop blows through when the watchdog recovers a whole week of renders at once.
   */
  async updateRenderStatuses(
    updates: { taskId: string; pattern: Pattern; status: RenderStatus }[],
  ): Promise<void> {
    if (updates.length === 0) return;
    const patches = await Promise.all(
      updates.map(async ({ taskId, pattern, status }) => {
        const row = await this.findQueueRow(taskId);
        return {
          rowNumber: row.rowNumber,
          patch: { [RENDER_COLUMNS[pattern].status]: status },
        };
      }),
    );
    await this.patchRows(SHEET_NAMES.contentQueue, patches);
  }

  /**
   * Marks a render as running and stamps when it started, which is what lets the watchdog
   * tell a slow render apart from one whose callback never arrived. Returns the attempt count.
   */
  async markRenderStarted(taskId: string, pattern: Pattern): Promise<number> {
    const columns = RENDER_COLUMNS[pattern];
    await this.ensureColumns(SHEET_NAMES.contentQueue, [columns.startedAt, columns.attempts]);
    const row = await this.findQueueRow(taskId);
    const attempts = (toNumber(row.values[columns.attempts]) ?? 0) + 1;
    await this.patchRow(SHEET_NAMES.contentQueue, row.rowNumber, {
      [columns.status]: 'Rendering',
      [columns.startedAt]: new Date().toISOString(),
      [columns.attempts]: String(attempts),
    });
    return attempts;
  }

  /** Counts a render that could not be started, leaving the row `Pending`. */
  async countRenderAttempt(taskId: string, pattern: Pattern): Promise<void> {
    const columns = RENDER_COLUMNS[pattern];
    await this.ensureColumns(SHEET_NAMES.contentQueue, [columns.attempts]);
    const row = await this.findQueueRow(taskId);
    await this.patchRow(SHEET_NAMES.contentQueue, row.rowNumber, {
      [columns.attempts]: String((toNumber(row.values[columns.attempts]) ?? 0) + 1),
    });
  }

  /** Every queue row, for the watchdog to audit statuses regardless of week. */
  async getAllQueueTasks(): Promise<ContentQueue[]> {
    const { rows } = await this.loadTable(SHEET_NAMES.contentQueue);
    return rows
      .filter((row) => row.values.task_id)
      .map((row) => GoogleSheetsService.toContentQueue(row.values));
  }

  async saveRenderOutput(output: RenderOutput): Promise<void> {
    const patch: Record<string, string> = {};
    if (output.creatomate_render_id_30s !== undefined) {
      patch.creatomate_render_id_30s = output.creatomate_render_id_30s;
    }
    if (output.video_url_30s !== undefined) patch.video_url_30s = output.video_url_30s;
    if (output.creatomate_render_id_65s !== undefined) {
      patch.creatomate_render_id_65s = output.creatomate_render_id_65s;
    }
    if (output.video_url_65s !== undefined) patch.video_url_65s = output.video_url_65s;
    if (output.duration_30s !== undefined) patch.duration_30s = String(output.duration_30s);
    if (output.duration_65s !== undefined) patch.duration_65s = String(output.duration_65s);
    if (output.rendered_at !== undefined) patch.rendered_at = output.rendered_at;
    if (output.background_url !== undefined) patch.background_url = output.background_url;
    if (output.cover_url !== undefined) patch[COVER_URL_COLUMN] = output.cover_url;
    if (output.cover_wide_url !== undefined) {
      patch[COVER_WIDE_URL_COLUMN] = output.cover_wide_url;
    }
    if (output.cover_attempts !== undefined) {
      patch[COVER_ATTEMPTS_COLUMN] = String(output.cover_attempts);
    }

    await this.ensureColumns(SHEET_NAMES.renderOutputs, [
      BACKGROUND_URL_COLUMN,
      COVER_URL_COLUMN,
      COVER_WIDE_URL_COLUMN,
      COVER_ATTEMPTS_COLUMN,
    ]);
    await this.upsertByTaskId(SHEET_NAMES.renderOutputs, output.task_id, patch);
  }

  /** Stores the background of many rows in one write, which the per-row loop would rate-limit. */
  async saveRenderBackgrounds(
    backgrounds: { taskId: string; backgroundUrl: string }[],
  ): Promise<void> {
    if (backgrounds.length === 0) return;
    await this.ensureColumns(SHEET_NAMES.renderOutputs, [BACKGROUND_URL_COLUMN]);
    const { rows } = await this.loadTable(SHEET_NAMES.renderOutputs);
    const patches = backgrounds.flatMap(({ taskId, backgroundUrl }) => {
      const row = rows.find((candidate) => candidate.values.task_id === taskId);
      if (!row) return [];
      return [{ rowNumber: row.rowNumber, patch: { [BACKGROUND_URL_COLUMN]: backgroundUrl } }];
    });
    await this.patchRows(SHEET_NAMES.renderOutputs, patches);
  }

  /**
   * Sends rendered rows back to the renderer: status `Pending` with a fresh attempt count, and the
   * stored cover dropped so it is drawn again on the background the new render picks.
   */
  async resetRenders(taskIds: string[], pattern: Pattern = '30s'): Promise<void> {
    if (taskIds.length === 0) return;
    const columns = RENDER_COLUMNS[pattern];
    await this.ensureColumns(SHEET_NAMES.contentQueue, [columns.attempts]);
    await this.ensureColumns(SHEET_NAMES.renderOutputs, [
      COVER_URL_COLUMN,
      COVER_WIDE_URL_COLUMN,
      COVER_ATTEMPTS_COLUMN,
    ]);
    const queue = await this.loadTable(SHEET_NAMES.contentQueue);
    const outputs = await this.loadTable(SHEET_NAMES.renderOutputs);
    const queuePatches = taskIds.map((taskId) => {
      const matches = queue.rows.filter((row) => row.values.task_id === taskId);
      const row =
        matches.find((candidate) => (candidate.values.post_status || 'Pending') !== 'Hold') ??
        matches[0];
      if (!row) throw new Error(`Task "${taskId}" not found in Content_Queue`);
      return { rowNumber: row.rowNumber, patch: { [columns.status]: 'Pending', [columns.attempts]: '0' } };
    });
    const outputPatches = taskIds.flatMap((taskId) => {
      const row = outputs.rows.find((candidate) => candidate.values.task_id === taskId);
      return row
        ? [
            {
              rowNumber: row.rowNumber,
              patch: {
                [COVER_URL_COLUMN]: '',
                [COVER_WIDE_URL_COLUMN]: '',
                [COVER_ATTEMPTS_COLUMN]: '0',
              },
            },
          ]
        : [];
    });
    await this.patchRows(SHEET_NAMES.contentQueue, queuePatches);
    await this.patchRows(SHEET_NAMES.renderOutputs, outputPatches);
  }

  async getRenderOutput(taskId: string): Promise<RenderOutput | null> {
    const { rows } = await this.loadTable(SHEET_NAMES.renderOutputs);
    const row = rows.find((candidate) => candidate.values.task_id === taskId);
    if (!row) return null;
    return {
      task_id: row.values.task_id,
      creatomate_render_id_30s: row.values.creatomate_render_id_30s || undefined,
      video_url_30s: row.values.video_url_30s || undefined,
      creatomate_render_id_65s: row.values.creatomate_render_id_65s || undefined,
      video_url_65s: row.values.video_url_65s || undefined,
      duration_30s: toNumber(row.values.duration_30s),
      duration_65s: toNumber(row.values.duration_65s),
      rendered_at: row.values.rendered_at || undefined,
      background_url: row.values[BACKGROUND_URL_COLUMN] || undefined,
      cover_url: row.values[COVER_URL_COLUMN] || undefined,
      cover_wide_url: row.values[COVER_WIDE_URL_COLUMN] || undefined,
      cover_attempts: toNumber(row.values[COVER_ATTEMPTS_COLUMN]),
    };
  }

  /**
   * Tasks still owed a post. `Error` rows come back too: a run that posted to some platforms and
   * then failed stores what it did in `posted_refs`, so the next run finishes the rest.
   *
   * Only the 30s render gates a post, because that is the video every platform publishes. The 65s
   * cut is picked up separately for the manual TikTok queue, so waiting for it here would let one
   * failed render silently cost the slot its post everywhere.
   */
  async getPendingPosts(): Promise<ContentQueue[]> {
    const { rows } = await this.loadTable(SHEET_NAMES.contentQueue);
    return rows
      .filter(
        (row) =>
          row.values.task_id &&
          ['Pending', 'Error'].includes(row.values.post_status || 'Pending'),
      )
      .filter(
        (row) =>
          row.values.render_status_30s === 'Rendered' &&
          row.values.script_status === 'Script_Done',
      )
      .map((row) => GoogleSheetsService.toContentQueue(row.values));
  }

  /**
   * Puts tasks whose posting window is long gone on hold. A reading nobody published is worthless
   * once its week has passed, and leaving it Pending keeps every later dispatch walking over it.
   * Returns the ids it parked.
   */
  async holdStalePosts(dueBefore: Date): Promise<string[]> {
    const { rows } = await this.loadTable(SHEET_NAMES.contentQueue);
    const stale = rows.filter(
      (row) =>
        row.values.task_id &&
        ['Pending', 'Error'].includes(row.values.post_status || 'Pending') &&
        !parsePostedRefs(row.values[POSTED_REFS_COLUMN])?.length &&
        Date.parse(row.values.scheduled_post_time) < dueBefore.getTime(),
    );
    if (stale.length === 0) return [];

    await this.patchRows(
      SHEET_NAMES.contentQueue,
      stale.map((row) => ({ rowNumber: row.rowNumber, patch: { post_status: 'Hold' } })),
    );
    return stale.map((row) => row.values.task_id);
  }

  /** Parks several tasks with a single write request. */
  async holdTasks(taskIds: string[]): Promise<void> {
    if (taskIds.length === 0) return;
    const patches = await Promise.all(
      taskIds.map(async (taskId) => {
        const row = await this.findQueueRow(taskId);
        return { rowNumber: row.rowNumber, patch: { post_status: 'Hold' } };
      }),
    );
    await this.patchRows(SHEET_NAMES.contentQueue, patches);
  }

  async updatePostStatus(taskId: string, status: PostStatus): Promise<void> {
    const row = await this.findQueueRow(taskId);
    await this.patchRow(SHEET_NAMES.contentQueue, row.rowNumber, {
      post_status: status,
    });
  }

  /**
   * Stores where the reading went live, so it can be retired when its week is over. A partial set
   * of refs is saved with status `Error`, which keeps the platforms already posted to out of the
   * retry instead of publishing them twice.
   */
  async markPosted(taskId: string, refs: PostedRef[], status: PostStatus = 'Posted'): Promise<void> {
    await this.ensureColumns(SHEET_NAMES.contentQueue, [
      POSTED_REFS_COLUMN,
      EXPIRED_AT_COLUMN,
      POSTED_AT_COLUMN,
    ]);
    const row = await this.findQueueRow(taskId);
    await this.patchRow(SHEET_NAMES.contentQueue, row.rowNumber, {
      post_status: status,
      [POSTED_REFS_COLUMN]: JSON.stringify(refs),
      ...(status === 'Posted' && !row.values[POSTED_AT_COLUMN]
        ? { [POSTED_AT_COLUMN]: new Date().toISOString() }
        : {}),
    });
  }

  /**
   * Forgets that a task was ever published, for a reading taken down because its script was
   * superseded. The containers go with it, so the next dispatch uploads the new video instead of
   * publishing the transcode of the old one.
   */
  async clearPostRecord(taskId: string): Promise<void> {
    await this.ensureColumns(SHEET_NAMES.contentQueue, [POSTED_REFS_COLUMN, EXPIRED_AT_COLUMN]);
    const row = await this.findQueueRow(taskId);
    await this.patchRow(SHEET_NAMES.contentQueue, row.rowNumber, {
      post_status: 'Pending',
      [POSTED_REFS_COLUMN]: '',
      [EXPIRED_AT_COLUMN]: '',
      [CONTAINER_COLUMNS.Instagram]: '',
      [CONTAINER_COLUMNS.Threads]: '',
      [CONTAINER_COLUMNS.Facebook]: '',
    });
  }

  async recordPostError(taskId: string, message: string, retry?: PostRetryState): Promise<void> {
    await this.ensureColumns(SHEET_NAMES.contentQueue, [POST_ERROR_COLUMN, POST_RETRY_COLUMN]);
    const row = await this.findQueueRow(taskId);
    await this.patchRow(SHEET_NAMES.contentQueue, row.rowNumber, {
      [POST_ERROR_COLUMN]: message.slice(0, 500),
      ...(retry ? { [POST_RETRY_COLUMN]: JSON.stringify(retry) } : {}),
    });
  }

  /**
   * Stops retrying a row: `Posted` when some platforms went live, `Hold` when none did. No
   * `posted_at` is written, since nothing was published by this call.
   */
  async givePostUp(
    taskId: string,
    refs: PostedRef[],
    reason: string,
    retry: PostRetryState | undefined,
    now: Date,
  ): Promise<void> {
    await this.ensureColumns(SHEET_NAMES.contentQueue, [
      POSTED_REFS_COLUMN,
      POST_ERROR_COLUMN,
      POST_RETRY_COLUMN,
    ]);
    const row = await this.findQueueRow(taskId);
    await this.patchRow(SHEET_NAMES.contentQueue, row.rowNumber, {
      post_status: refs.length > 0 ? 'Posted' : 'Hold',
      [POSTED_REFS_COLUMN]: JSON.stringify(refs),
      [POST_ERROR_COLUMN]: reason.slice(0, 500),
      [POST_RETRY_COLUMN]: JSON.stringify({
        failures: retry?.failures ?? {},
        gave_up_at: now.toISOString(),
      }),
    });
  }

  /**
   * Reserves a row for one dispatch run. Two runs overlapping (the cron and a manual call, or a
   * run that outlived its window) both saw the row as due and uploaded it twice; the claim is
   * written, read back after a pause, and only the run whose token survived posts. Returns the
   * row as it is now, so the posted_refs another run wrote meanwhile are not posted again.
   */
  async claimPost(taskId: string, ttlMs: number): Promise<ContentQueue | null> {
    await this.ensureColumns(SHEET_NAMES.contentQueue, [POST_CLAIM_COLUMN]);
    const current = await this.findQueueRow(taskId);
    const [, claimedAt] = (current.values[POST_CLAIM_COLUMN] || '').split('@');
    if (claimedAt && Date.now() - Date.parse(claimedAt) < ttlMs) return null;
    const token = `${Math.random().toString(36).slice(2)}@${new Date().toISOString()}`;
    await this.patchRow(SHEET_NAMES.contentQueue, current.rowNumber, {
      [POST_CLAIM_COLUMN]: token,
    });
    await new Promise((resolve) => setTimeout(resolve, 3000));
    this.invalidate(SHEET_NAMES.contentQueue);
    const row = await this.findQueueRow(taskId);
    if (row.values[POST_CLAIM_COLUMN] !== token) return null;
    if (!['Pending', 'Error'].includes(row.values.post_status || 'Pending')) return null;
    return GoogleSheetsService.toContentQueue(row.values);
  }

  /** Pass an empty id once the container has been published or has to be recreated. */
  async setPlatformContainer(
    taskId: string,
    platform: ContainerPlatform,
    containerId: string,
  ): Promise<void> {
    const column = CONTAINER_COLUMNS[platform];
    await this.ensureColumns(SHEET_NAMES.contentQueue, [column]);
    const row = await this.findQueueRow(taskId);
    await this.patchRow(SHEET_NAMES.contentQueue, row.rowNumber, { [column]: containerId });
  }

  /** Sign readings that are live, dated before `weekEndedBefore`, and not retired yet. */
  async getExpirablePosts(weekEndedBefore: (weekId: string) => boolean): Promise<ExpirablePost[]> {
    const { rows } = await this.loadTable(SHEET_NAMES.contentQueue);
    return rows
      .filter(
        (row) =>
          row.values.target_type === 'Zodiac_Sign' &&
          row.values.post_status === 'Posted' &&
          !row.values[EXPIRED_AT_COLUMN] &&
          row.values[POSTED_REFS_COLUMN] &&
          weekEndedBefore(row.values.week_id),
      )
      .map((row) => ({
        task: GoogleSheetsService.toContentQueue(row.values),
        refs: JSON.parse(row.values[POSTED_REFS_COLUMN]) as PostedRef[],
      }));
  }

  /**
   * Records which platforms are already taken down. The row only counts as expired once every
   * platform is, so a run that retires three of four leaves the fourth for the next one without
   * touching what it already did.
   */
  async saveRetirement(taskId: string, refs: PostedRef[], note: string): Promise<void> {
    await this.saveRetirements([{ taskId, refs, note }]);
  }

  /** Batches retirement updates into one write so an expiry run stays far under Sheets quotas. */
  async saveRetirements(
    updates: { taskId: string; refs: PostedRef[]; note: string }[],
  ): Promise<void> {
    if (updates.length === 0) return;
    await this.ensureColumns(SHEET_NAMES.contentQueue, [POSTED_REFS_COLUMN, EXPIRED_AT_COLUMN]);
    const now = new Date().toISOString();
    const patches = await Promise.all(
      updates.map(async ({ taskId, refs, note }) => {
        const row = await this.findQueueRow(taskId);
        const patch: Record<string, string> = { [POSTED_REFS_COLUMN]: JSON.stringify(refs) };
        if (refs.every((ref) => ref.retired)) {
          patch[EXPIRED_AT_COLUMN] = `${now} ${note}`.trim();
        }
        return { rowNumber: row.rowNumber, patch };
      }),
    );
    await this.patchRows(SHEET_NAMES.contentQueue, patches);
  }

  /**
   * Remembers the OAuth state of a consent flow that is finished on another device, where the
   * state cookie of the browser that started it is not available.
   */
  async setThreadsOauthState(channelId: string, state: string): Promise<void> {
    await this.ensureColumns(SHEET_NAMES.channels, [THREADS_OAUTH_STATE_COLUMN]);
    await this.updateChannelTokens(channelId, { [THREADS_OAUTH_STATE_COLUMN]: state });
  }

  async getThreadsOauthState(channelId: string): Promise<string> {
    const { rows } = await this.loadTable(SHEET_NAMES.channels);
    const row = rows.find((candidate) => candidate.values.channel_id === channelId);
    return row?.values[THREADS_OAUTH_STATE_COLUMN] ?? '';
  }

  /** One Facebook consent covers every page, so its state lives on the ja row alone. */
  async setFacebookOauthState(channelId: string, state: string): Promise<void> {
    await this.ensureColumns(SHEET_NAMES.channels, [FACEBOOK_OAUTH_STATE_COLUMN]);
    await this.updateChannelTokens(channelId, { [FACEBOOK_OAUTH_STATE_COLUMN]: state });
  }

  async getFacebookOauthState(channelId: string): Promise<string> {
    const { rows } = await this.loadTable(SHEET_NAMES.channels);
    const row = rows.find((candidate) => candidate.values.channel_id === channelId);
    return row?.values[FACEBOOK_OAUTH_STATE_COLUMN] ?? '';
  }

  /** Persists rotated OAuth tokens back onto the channel's row. */
  async updateChannelTokens(channelId: string, patch: Record<string, string>): Promise<void> {
    const { rows } = await this.loadTable(SHEET_NAMES.channels);
    const row = rows.find((candidate) => candidate.values.channel_id === channelId);
    if (!row) {
      throw new Error(`channel_id "${channelId}" not found in ${SHEET_NAMES.channels}`);
    }
    await this.patchRow(SHEET_NAMES.channels, row.rowNumber, patch);
  }

  /** Channel rows are hand-written, so the platform is matched without regard to case. */
  /** Creates the `Stories` sheet the first time a story is queued. */
  private ensureStoriesSheet(): Promise<void> {
    this.storiesSheetReady ??= this.createStoriesSheet().catch((error: unknown) => {
      this.storiesSheetReady = undefined;
      throw error;
    });
    return this.storiesSheetReady;
  }

  private async storiesSheetExists(): Promise<boolean> {
    const metadata = await withQuotaRetry(() =>
      this.sheets.spreadsheets.get({
        spreadsheetId: this.spreadsheetId,
        fields: 'sheets(properties(title))',
      }),
    );
    return Boolean(
      metadata.data.sheets?.some((sheet) => sheet.properties?.title === SHEET_NAMES.stories),
    );
  }

  private async createStoriesSheet(): Promise<void> {
    if (!(await this.storiesSheetExists())) {
      try {
        await withQuotaRetry(() =>
          this.sheets.spreadsheets.batchUpdate({
            spreadsheetId: this.spreadsheetId,
            requestBody: {
              requests: [{ addSheet: { properties: { title: SHEET_NAMES.stories } } }],
            },
          }),
        );
      } catch (error) {
        // Another run may have created it in the meantime.
        if (!(await this.storiesSheetExists())) throw error;
      }
    }
    const header = await withQuotaRetry(() =>
      this.sheets.spreadsheets.values.get({
        spreadsheetId: this.spreadsheetId,
        range: `${SHEET_NAMES.stories}!1:1`,
      }),
    );
    if (!header.data.values?.[0]?.length) {
      await withQuotaRetry(() =>
        this.sheets.spreadsheets.values.update({
          spreadsheetId: this.spreadsheetId,
          range: `${SHEET_NAMES.stories}!A1`,
          valueInputOption: 'RAW',
          requestBody: { values: [STORY_COLUMNS] },
        }),
      );
      this.invalidate(SHEET_NAMES.stories);
    }
  }

  async getStories(): Promise<StoryItem[]> {
    await this.ensureStoriesSheet();
    const { rows } = await this.loadTable(SHEET_NAMES.stories);
    return rows
      .filter((row) => row.values.story_id)
      .map((row) => ({
        story_id: row.values.story_id,
        lang_code: row.values.lang_code as Language,
        platform: row.values.platform as StoryItem['platform'],
        video_url: row.values.video_url,
        post_after: row.values.post_after,
        container_id: row.values.container_id || undefined,
        status: (row.values.status || 'Pending') as StoryItem['status'],
        media_id: row.values.media_id || undefined,
        attempts: toNumber(row.values.attempts) ?? 0,
        note: row.values.note || undefined,
      }));
  }

  /** Queues stories, skipping any `story_id` + platform already queued. */
  async addStories(items: StoryItem[]): Promise<number> {
    const existing = new Set((await this.getStories()).map((s) => `${s.story_id}/${s.platform}`));
    const fresh = items.filter((item) => !existing.has(`${item.story_id}/${item.platform}`));
    const now = new Date().toISOString();
    await this.appendRows(
      SHEET_NAMES.stories,
      fresh.map((item) => ({
        ...Object.fromEntries(Object.entries(item).map(([key, value]) => [key, String(value ?? '')])),
        updated_at: now,
      })),
    );
    return fresh.length;
  }

  async updateStory(
    storyId: string,
    platform: StoryItem['platform'],
    patch: Partial<Record<'container_id' | 'status' | 'media_id' | 'attempts' | 'note', string>>,
  ): Promise<void> {
    await this.ensureStoriesSheet();
    const { rows } = await this.loadTable(SHEET_NAMES.stories);
    const row = rows.find(
      (candidate) =>
        candidate.values.story_id === storyId && candidate.values.platform === platform,
    );
    if (!row) throw new Error(`Story ${storyId}/${platform} not found`);
    await this.patchRow(SHEET_NAMES.stories, row.rowNumber, {
      ...patch,
      updated_at: new Date().toISOString(),
    });
  }

  private async ensureThreadsNewsletterLogSheet(): Promise<void> {
    if (!this.threadsNewsletterLogReady) {
      this.threadsNewsletterLogReady = this.createThreadsNewsletterLogSheet().catch((error) => {
        this.threadsNewsletterLogReady = undefined;
        throw error;
      });
    }
    return this.threadsNewsletterLogReady;
  }

  private async threadsNewsletterLogExists(): Promise<boolean> {
    const metadata = await withQuotaRetry(() =>
      this.sheets.spreadsheets.get({
        spreadsheetId: this.spreadsheetId,
        fields: 'sheets(properties(title))',
      }),
    );
    return Boolean(
      metadata.data.sheets?.some(
        (sheet) => sheet.properties?.title === SHEET_NAMES.threadsNewsletterLog,
      ),
    );
  }

  private async createThreadsNewsletterLogSheet(): Promise<void> {
    if (!(await this.threadsNewsletterLogExists())) {
      try {
        await withQuotaRetry(() =>
          this.sheets.spreadsheets.batchUpdate({
            spreadsheetId: this.spreadsheetId,
            requestBody: {
              requests: [{ addSheet: { properties: { title: SHEET_NAMES.threadsNewsletterLog } } }],
            },
          }),
        );
      } catch (error) {
        if (!(await this.threadsNewsletterLogExists())) throw error;
      }
    }
    const header = await withQuotaRetry(() =>
      this.sheets.spreadsheets.values.get({
        spreadsheetId: this.spreadsheetId,
        range: `${SHEET_NAMES.threadsNewsletterLog}!1:1`,
      }),
    );
    if (!header.data.values?.[0]?.length) {
      await withQuotaRetry(() =>
        this.sheets.spreadsheets.values.update({
          spreadsheetId: this.spreadsheetId,
          range: `${SHEET_NAMES.threadsNewsletterLog}!A1`,
          valueInputOption: 'RAW',
          requestBody: { values: [THREADS_NEWSLETTER_LOG_COLUMNS] },
        }),
      );
      this.invalidate(SHEET_NAMES.threadsNewsletterLog);
    }
  }

  async getThreadsNewsletterLogs(): Promise<ThreadsNewsletterLogEntry[]> {
    await this.ensureThreadsNewsletterLogSheet();
    const { rows } = await this.loadTable(SHEET_NAMES.threadsNewsletterLog);
    return rows
      .filter((row) => row.values.issue_id && row.values.lang_code)
      .map((row) => ({
        issue_id: row.values.issue_id,
        lang_code: row.values.lang_code as Language,
        status: (row.values.status === 'Posted' ? 'Posted' : 'Failed') as 'Posted' | 'Failed',
        attempts: toNumber(row.values.attempts) ?? 0,
        post_id: row.values.post_id || undefined,
        reply_id: row.values.reply_id || undefined,
        error: row.values.error || undefined,
        updated_at: row.values.updated_at || undefined,
      }));
  }

  async recordThreadsNewsletterLog(entry: Omit<ThreadsNewsletterLogEntry, 'updated_at'>): Promise<void> {
    await this.ensureThreadsNewsletterLogSheet();
    const { rows } = await this.loadTable(SHEET_NAMES.threadsNewsletterLog);
    const existing = rows.find(
      (row) => row.values.issue_id === entry.issue_id && row.values.lang_code === entry.lang_code,
    );
    const values: Record<string, string> = {
      issue_id: entry.issue_id,
      lang_code: entry.lang_code,
      status: entry.status,
      attempts: String(entry.attempts),
      post_id: entry.post_id ?? '',
      reply_id: entry.reply_id ?? '',
      error: (entry.error ?? '').slice(0, 300),
      updated_at: new Date().toISOString(),
    };
    if (existing) {
      await this.patchRow(SHEET_NAMES.threadsNewsletterLog, existing.rowNumber, values);
    } else {
      await this.appendRow(SHEET_NAMES.threadsNewsletterLog, values);
    }
  }

  private async ensureXNewsletterLogSheet(): Promise<void> {
    if (!this.xNewsletterLogReady) {
      this.xNewsletterLogReady = this.createNewsletterLogSheet(SHEET_NAMES.xNewsletterLog).catch(
        (error) => {
          this.xNewsletterLogReady = undefined;
          throw error;
        },
      );
    }
    return this.xNewsletterLogReady;
  }

  private async createNewsletterLogSheet(sheetName: SheetName): Promise<void> {
    const exists = async (): Promise<boolean> => {
      const metadata = await withQuotaRetry(() =>
        this.sheets.spreadsheets.get({
          spreadsheetId: this.spreadsheetId,
          fields: 'sheets(properties(title))',
        }),
      );
      return Boolean(metadata.data.sheets?.some((sheet) => sheet.properties?.title === sheetName));
    };
    if (!(await exists())) {
      try {
        await withQuotaRetry(() =>
          this.sheets.spreadsheets.batchUpdate({
            spreadsheetId: this.spreadsheetId,
            requestBody: { requests: [{ addSheet: { properties: { title: sheetName } } }] },
          }),
        );
      } catch (error) {
        if (!(await exists())) throw error;
      }
    }
    const header = await withQuotaRetry(() =>
      this.sheets.spreadsheets.values.get({
        spreadsheetId: this.spreadsheetId,
        range: `${sheetName}!1:1`,
      }),
    );
    if (!header.data.values?.[0]?.length) {
      await withQuotaRetry(() =>
        this.sheets.spreadsheets.values.update({
          spreadsheetId: this.spreadsheetId,
          range: `${sheetName}!A1`,
          valueInputOption: 'RAW',
          requestBody: { values: [THREADS_NEWSLETTER_LOG_COLUMNS] },
        }),
      );
      this.invalidate(sheetName);
    }
  }

  async getXNewsletterLogs(): Promise<ThreadsNewsletterLogEntry[]> {
    await this.ensureXNewsletterLogSheet();
    const { rows } = await this.loadTable(SHEET_NAMES.xNewsletterLog);
    return rows
      .filter((row) => row.values.issue_id && row.values.lang_code)
      .map((row) => ({
        issue_id: row.values.issue_id,
        lang_code: row.values.lang_code as Language,
        status: (row.values.status === 'Posted' ? 'Posted' : 'Failed') as 'Posted' | 'Failed',
        attempts: toNumber(row.values.attempts) ?? 0,
        post_id: row.values.post_id || undefined,
        reply_id: row.values.reply_id || undefined,
        error: row.values.error || undefined,
        updated_at: row.values.updated_at || undefined,
      }));
  }

  async recordXNewsletterLog(entry: Omit<ThreadsNewsletterLogEntry, 'updated_at'>): Promise<void> {
    await this.ensureXNewsletterLogSheet();
    const { rows } = await this.loadTable(SHEET_NAMES.xNewsletterLog);
    const existing = rows.find(
      (row) => row.values.issue_id === entry.issue_id && row.values.lang_code === entry.lang_code,
    );
    const values: Record<string, string> = {
      issue_id: entry.issue_id,
      lang_code: entry.lang_code,
      status: entry.status,
      attempts: String(entry.attempts),
      post_id: entry.post_id ?? '',
      reply_id: entry.reply_id ?? '',
      error: (entry.error ?? '').slice(0, 300),
      updated_at: new Date().toISOString(),
    };
    if (existing) {
      await this.patchRow(SHEET_NAMES.xNewsletterLog, existing.rowNumber, values);
    } else {
      await this.appendRow(SHEET_NAMES.xNewsletterLog, values);
    }
  }

  private async ensureThreadsInteractiveLogSheet(): Promise<void> {
    if (!this.threadsInteractiveLogReady) {
      this.threadsInteractiveLogReady = this.createNewsletterLogSheet(
        SHEET_NAMES.threadsInteractiveLog,
      ).catch((error) => {
        this.threadsInteractiveLogReady = undefined;
        throw error;
      });
    }
    return this.threadsInteractiveLogReady;
  }

  async getThreadsInteractiveLogs(): Promise<ThreadsNewsletterLogEntry[]> {
    await this.ensureThreadsInteractiveLogSheet();
    const { rows } = await this.loadTable(SHEET_NAMES.threadsInteractiveLog);
    return rows
      .filter((row) => row.values.issue_id && row.values.lang_code)
      .map((row) => ({
        issue_id: row.values.issue_id,
        lang_code: row.values.lang_code as Language,
        status: (row.values.status === 'Posted' ? 'Posted' : 'Failed') as 'Posted' | 'Failed',
        attempts: toNumber(row.values.attempts) ?? 0,
        post_id: row.values.post_id || undefined,
        reply_id: row.values.reply_id || undefined,
        error: row.values.error || undefined,
        updated_at: row.values.updated_at || undefined,
      }));
  }

  async recordThreadsInteractiveLog(
    entry: Omit<ThreadsNewsletterLogEntry, 'updated_at'>,
  ): Promise<void> {
    await this.ensureThreadsInteractiveLogSheet();
    const { rows } = await this.loadTable(SHEET_NAMES.threadsInteractiveLog);
    const existing = rows.find(
      (row) => row.values.issue_id === entry.issue_id && row.values.lang_code === entry.lang_code,
    );
    const values: Record<string, string> = {
      issue_id: entry.issue_id,
      lang_code: entry.lang_code,
      status: entry.status,
      attempts: String(entry.attempts),
      post_id: entry.post_id ?? '',
      reply_id: entry.reply_id ?? '',
      error: (entry.error ?? '').slice(0, 300),
      updated_at: new Date().toISOString(),
    };
    if (existing) {
      await this.patchRow(SHEET_NAMES.threadsInteractiveLog, existing.rowNumber, values);
    } else {
      await this.appendRow(SHEET_NAMES.threadsInteractiveLog, values);
    }
  }

  private async ensureXInteractiveLogSheet(): Promise<void> {
    if (!this.xInteractiveLogReady) {
      this.xInteractiveLogReady = this.createNewsletterLogSheet(
        SHEET_NAMES.xInteractiveLog,
      ).catch((error) => {
        this.xInteractiveLogReady = undefined;
        throw error;
      });
    }
    return this.xInteractiveLogReady;
  }

  async getXInteractiveLogs(): Promise<ThreadsNewsletterLogEntry[]> {
    await this.ensureXInteractiveLogSheet();
    const { rows } = await this.loadTable(SHEET_NAMES.xInteractiveLog);
    return rows
      .filter((row) => row.values.issue_id && row.values.lang_code)
      .map((row) => ({
        issue_id: row.values.issue_id,
        lang_code: row.values.lang_code as Language,
        status: (row.values.status === 'Posted' ? 'Posted' : 'Failed') as 'Posted' | 'Failed',
        attempts: toNumber(row.values.attempts) ?? 0,
        post_id: row.values.post_id || undefined,
        reply_id: row.values.reply_id || undefined,
        error: row.values.error || undefined,
        updated_at: row.values.updated_at || undefined,
      }));
  }

  async recordXInteractiveLog(
    entry: Omit<ThreadsNewsletterLogEntry, 'updated_at'>,
  ): Promise<void> {
    await this.ensureXInteractiveLogSheet();
    const { rows } = await this.loadTable(SHEET_NAMES.xInteractiveLog);
    const existing = rows.find(
      (row) => row.values.issue_id === entry.issue_id && row.values.lang_code === entry.lang_code,
    );
    const values: Record<string, string> = {
      issue_id: entry.issue_id,
      lang_code: entry.lang_code,
      status: entry.status,
      attempts: String(entry.attempts),
      post_id: entry.post_id ?? '',
      reply_id: entry.reply_id ?? '',
      error: (entry.error ?? '').slice(0, 300),
      updated_at: new Date().toISOString(),
    };
    if (existing) {
      await this.patchRow(SHEET_NAMES.xInteractiveLog, existing.rowNumber, values);
    } else {
      await this.appendRow(SHEET_NAMES.xInteractiveLog, values);
    }
  }

  private async ensureXAccountsSheet(): Promise<void> {
    if (!this.xAccountsReady) {
      this.xAccountsReady = this.createSheetWithHeader(
        SHEET_NAMES.xAccounts,
        X_ACCOUNTS_COLUMNS,
      ).catch((error) => {
        this.xAccountsReady = undefined;
        throw error;
      });
    }
    return this.xAccountsReady;
  }

  private async createSheetWithHeader(sheetName: SheetName, columns: string[]): Promise<void> {
    const exists = async (): Promise<boolean> => {
      const metadata = await withQuotaRetry(() =>
        this.sheets.spreadsheets.get({
          spreadsheetId: this.spreadsheetId,
          fields: 'sheets(properties(title))',
        }),
      );
      return Boolean(metadata.data.sheets?.some((sheet) => sheet.properties?.title === sheetName));
    };
    if (!(await exists())) {
      try {
        await withQuotaRetry(() =>
          this.sheets.spreadsheets.batchUpdate({
            spreadsheetId: this.spreadsheetId,
            requestBody: { requests: [{ addSheet: { properties: { title: sheetName } } }] },
          }),
        );
      } catch (error) {
        if (!(await exists())) throw error;
      }
    }
    const header = await withQuotaRetry(() =>
      this.sheets.spreadsheets.values.get({
        spreadsheetId: this.spreadsheetId,
        range: `${sheetName}!1:1`,
      }),
    );
    if (!header.data.values?.[0]?.length) {
      await withQuotaRetry(() =>
        this.sheets.spreadsheets.values.update({
          spreadsheetId: this.spreadsheetId,
          range: `${sheetName}!A1`,
          valueInputOption: 'RAW',
          requestBody: { values: [columns] },
        }),
      );
      this.invalidate(sheetName);
    }
  }

  async getXAccounts(): Promise<XAccountRecord[]> {
    await this.ensureXAccountsSheet();
    const { rows } = await this.loadTable(SHEET_NAMES.xAccounts);
    return rows
      .filter((row) => row.values.lang_code === 'ja' || row.values.lang_code === 'en')
      .map((row) => ({
        lang_code: row.values.lang_code as 'ja' | 'en',
        x_user_id: row.values.x_user_id || undefined,
        username: row.values.username || undefined,
        access_token: row.values.access_token || undefined,
        refresh_token: row.values.refresh_token || undefined,
        expires_at: row.values.expires_at || undefined,
        oauth_state: row.values.oauth_state || undefined,
        code_verifier: row.values.code_verifier || undefined,
        updated_at: row.values.updated_at || undefined,
      }));
  }

  async getXAccount(lang: 'ja' | 'en'): Promise<XAccountRecord | null> {
    const accounts = await this.getXAccounts();
    return accounts.find((acc) => acc.lang_code === lang) ?? null;
  }

  async upsertXAccount(
    lang: 'ja' | 'en',
    patch: Partial<Omit<XAccountRecord, 'lang_code' | 'updated_at'>>,
  ): Promise<void> {
    await this.ensureXAccountsSheet();
    const { rows } = await this.loadTable(SHEET_NAMES.xAccounts);
    const existing = rows.find((row) => row.values.lang_code === lang);
    const now = new Date().toISOString();
    if (existing) {
      const updates: Record<string, string> = { updated_at: now };
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) updates[k] = v;
      }
      await this.patchRow(SHEET_NAMES.xAccounts, existing.rowNumber, updates);
    } else {
      await this.appendRow(SHEET_NAMES.xAccounts, {
        lang_code: lang,
        x_user_id: patch.x_user_id ?? '',
        username: patch.username ?? '',
        access_token: patch.access_token ?? '',
        refresh_token: patch.refresh_token ?? '',
        expires_at: patch.expires_at ?? '',
        oauth_state: patch.oauth_state ?? '',
        code_verifier: patch.code_verifier ?? '',
        updated_at: now,
      });
    }
  }

  async getChannelConfig(lang_code: Language, platform: Platform): Promise<Channel | null> {
    const { rows } = await this.loadTable(SHEET_NAMES.channels);
    const row = rows.find(
      (candidate) =>
        candidate.values.lang_code === lang_code &&
        candidate.values.platform?.toLowerCase() === platform.toLowerCase(),
    );
    if (!row) return null;
    return {
      channel_id: row.values.channel_id,
      platform,
      lang_code: row.values.lang_code as Language,
      account_handle: row.values.account_handle,
      youtube_refresh_token: row.values.youtube_refresh_token || undefined,
      youtube_client_id: row.values.youtube_client_id || undefined,
      youtube_client_secret: row.values.youtube_client_secret || undefined,
      youtube_playlist_weekly: row.values.youtube_playlist_weekly || undefined,
      youtube_playlist_theme: row.values.youtube_playlist_theme || undefined,
      tiktok_access_token: row.values.tiktok_access_token || undefined,
      tiktok_refresh_token: row.values.tiktok_refresh_token || undefined,
      tiktok_token_expires_at: row.values.tiktok_token_expires_at || undefined,
      ig_access_token: row.values.ig_access_token || undefined,
      ig_user_id: row.values.ig_user_id || undefined,
      threads_access_token: row.values.threads_access_token || undefined,
      threads_user_id: row.values.threads_user_id || undefined,
      threads_token_expires_at: row.values.threads_token_expires_at || undefined,
      fb_page_id: row.values.fb_page_id || undefined,
      fb_page_access_token: row.values.fb_page_access_token || undefined,
      creatomate_template_30s: row.values.creatomate_template_30s,
      creatomate_template_65s: row.values.creatomate_template_65s,
      posting_paused_until: row.values.posting_paused_until || undefined,
    };
  }
}
