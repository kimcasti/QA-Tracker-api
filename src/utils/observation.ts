import { randomBytes } from 'node:crypto';
import sanitizeHtml from 'sanitize-html';
import { errors } from '@strapi/utils';
import { sanitizeNotebookHtml } from './exploratory-notebook';

export const OBSERVATION_UID = 'api::observation.observation';
export const OBSERVATION_SOURCE_UID = 'api::observation-source.observation-source';
export const OBSERVATION_STATUSES = ['pending', 'in_progress', 'resolved'] as const;
export const OBSERVATION_RESULTS = ['ok', 'observation'] as const;
export const INGEST_KEY_PATTERN = /^qao_[a-f0-9]{48}$/;

// Light fields the list endpoint always returns (never screenshot / noteHtml / context).
export const OBSERVATION_LIST_FIELDS = [
  'reporterName', 'reporterEmail', 'result', 'category', 'noteText', 'hasScreenshot', 'hasRecording', 'route',
  'module', 'sourceApp', 'status', 'createdAt', 'updatedAt', 'resolvedAt',
];

export const MAX_NOTE_HTML = 2_000_000;
export const MAX_SCREENSHOT = 2_800_000;
export const MAX_RECORDING = 3_500_000;
const MAX_CONTEXT_BYTES = 16 * 1024;
const MAX_CONCLUSION = 5000;
const SENSITIVE_KEY = /(token|secret|password|passwd|pwd|auth|session|apikey|api_key|key|code|otp|jwt|signature|sig)/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Public by design (embedded in the host app's frontend, only allows creating observations,
// rotatable), so it is stored in clear: the integrator must be able to see it again.
export function generateIngestKey() {
  return `qao_${randomBytes(24).toString('hex')}`;
}

const invalid = (message: string) => new errors.ValidationError(message);
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const clean = (value: unknown, max: number) =>
  // eslint-disable-next-line no-control-regex
  typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isoDate = (value: unknown) => {
  if (typeof value !== 'string') return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
};

function limitedEntries(value: unknown) {
  if (!isPlainObject(value)) return [] as Array<[string, unknown]>;
  return Object.entries(value)
    .filter(([key]) => key.length > 0 && key.length <= 60 && !FORBIDDEN_KEYS.has(key) && !SENSITIVE_KEY.test(key))
    .slice(0, 30);
}

function stringMap(value: unknown) {
  const out: Record<string, string> = {};
  for (const [key, item] of limitedEntries(value)) if (typeof item === 'string') out[key] = clean(item, 500);
  return out;
}

function scalarMap(value: unknown, allowArrays: boolean) {
  const out: Record<string, string | number | boolean | string[]> = {};
  for (const [key, item] of limitedEntries(value)) {
    if (typeof item === 'string') out[key] = clean(item, 500);
    else if (typeof item === 'boolean' || finite(item)) out[key] = item;
    else if (allowArrays && Array.isArray(item)) {
      out[key] = item.filter((entry): entry is string => typeof entry === 'string').slice(0, 20).map(entry => clean(entry, 500));
    }
  }
  return out;
}

function size(value: unknown) {
  return isPlainObject(value) && finite(value.width) && finite(value.height)
    ? { width: value.width, height: value.height } : undefined;
}

// Allow-list sanitizer: unknown keys are dropped (not rejected). Pure and synchronous.
export function sanitizeObservationContext(input: unknown) {
  if (!isPlainObject(input)) throw invalid('Context must be an object.');
  const context: Record<string, unknown> = { schemaVersion: 1 };

  if (isPlainObject(input.app) && clean(input.app.name, 500)) {
    context.app = {
      name: clean(input.app.name, 500),
      ...(clean(input.app.version, 500) ? { version: clean(input.app.version, 500) } : {}),
      ...(clean(input.app.environment, 500) ? { environment: clean(input.app.environment, 500) } : {}),
    };
  }
  if (isPlainObject(input.page) && clean(input.page.path, 500)) {
    const page = input.page;
    context.page = {
      path: clean(page.path, 500),
      ...(isPlainObject(page.query) ? { query: stringMap(page.query) } : {}),
      ...(clean(page.hash, 500) ? { hash: clean(page.hash, 500) } : {}),
      ...(clean(page.title, 500) ? { title: clean(page.title, 500) } : {}),
      ...(clean(page.module, 500) ? { module: clean(page.module, 500) } : {}),
    };
  }
  if (isPlainObject(input.filters)) context.filters = scalarMap(input.filters, true);
  if (isPlainObject(input.state)) context.state = scalarMap(input.state, false);
  if (Array.isArray(input.trail)) {
    context.trail = input.trail.slice(0, 10).flatMap(item => {
      if (!isPlainObject(item) || !clean(item.path, 500)) return [];
      const enteredAt = isoDate(item.enteredAt);
      if (!enteredAt || !finite(item.secondsOnPage)) return [];
      return [{ path: clean(item.path, 500), enteredAt, secondsOnPage: item.secondsOnPage }];
    });
  }
  if (isPlainObject(input.device)) {
    const device = input.device;
    const viewport = size(device.viewport);
    const screen = size(device.screen);
    context.device = {
      ...(viewport ? { viewport } : {}),
      ...(screen ? { screen } : {}),
      ...(finite(device.pixelRatio) ? { pixelRatio: device.pixelRatio } : {}),
      ...(clean(device.userAgent, 400) ? { userAgent: clean(device.userAgent, 400) } : {}),
      ...(clean(device.language, 500) ? { language: clean(device.language, 500) } : {}),
      ...(clean(device.timezone, 500) ? { timezone: clean(device.timezone, 500) } : {}),
    };
  }
  if (finite(input.secondsOnPage)) context.secondsOnPage = input.secondsOnPage;
  const capturedAt = isoDate(input.capturedAt);
  if (capturedAt) context.capturedAt = capturedAt;

  if (Buffer.byteLength(JSON.stringify(context), 'utf8') > MAX_CONTEXT_BYTES) {
    throw invalid('Context is too large (16 KB maximum).');
  }
  return context;
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&nbsp;': ' ' };

// Plain text derived from already-sanitized HTML, for the table summary.
export function htmlToPlainText(html: string, max = 500) {
  const spaced = html.replace(/<\/?(p|div|li|h[1-3]|tr|blockquote|pre|br)\b[^>]*>/gi, ' ');
  const text = sanitizeHtml(spaced, { allowedTags: [], allowedAttributes: {} })
    .replace(/&(amp|lt|gt|quot|#39|#x27|nbsp);/g, entity => ENTITIES[entity])
    .replace(/\s+/g, ' ').trim();
  return text.slice(0, max);
}

export const MAX_EXCERPT = 140;

// One-line preview of `noteText` (already plain text). Counts code points so an emoji is never split.
export function observationExcerpt(noteText: unknown) {
  if (typeof noteText !== 'string') return '';
  const text = noteText.replace(/\s+/g, ' ').trim();
  const chars = Array.from(text);
  if (chars.length <= MAX_EXCERPT) return text;
  return `${chars.slice(0, MAX_EXCERPT - 1).join('').trimEnd()}…`;
}

// The declared video type must match the real container: WebM/Matroska starts with the EBML magic
// 1A 45 DF A3, MP4 has an `ftyp` box at bytes 4-7. Only the first 12 bytes are decoded.
function recordingSignatureMatches(type: string, dataUrl: string) {
  const comma = dataUrl.indexOf(',');
  const head = Buffer.from(dataUrl.slice(comma + 1, comma + 1 + 16), 'base64');
  if (type === 'webm') return head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
  return head.length >= 8 && head.subarray(4, 8).toString('latin1') === 'ftyp';
}

export function normalizeObservationPayload(data: unknown, options: { recordingEnabled?: boolean } = {}) {
  if (!isPlainObject(data)) throw invalid('Observation data is required.');

  const reporterName = clean(data.reporterName, 10_000);
  if (!reporterName || reporterName.length > 120) throw invalid('reporterName is required (1 to 120 characters).');

  const email = typeof data.reporterEmail === 'string' ? data.reporterEmail.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email)) {
    throw invalid('reporterEmail must be a valid email address.');
  }

  let reporterExternalId: string | null = null;
  if (data.reporterExternalId !== undefined && data.reporterExternalId !== null && data.reporterExternalId !== '') {
    if (typeof data.reporterExternalId !== 'string') throw invalid('reporterExternalId must be a string.');
    reporterExternalId = clean(data.reporterExternalId, 10_000);
    if (reporterExternalId.length > 120) throw invalid('reporterExternalId is too long (120 characters maximum).');
    reporterExternalId ||= null;
  }

  if (!(OBSERVATION_RESULTS as readonly unknown[]).includes(data.result)) throw invalid('result must be "ok" or "observation".');
  const result = data.result as (typeof OBSERVATION_RESULTS)[number];

  let category: string | null = null;
  if (data.category !== undefined && data.category !== null && data.category !== '') {
    if (typeof data.category !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(data.category)) throw invalid('category is invalid.');
    category = data.category;
  }

  const rawHtml = data.noteHtml === undefined || data.noteHtml === null ? '' : data.noteHtml;
  if (typeof rawHtml !== 'string') throw invalid('noteHtml must be a string.');
  if (rawHtml.length > MAX_NOTE_HTML) throw invalid('noteHtml is too large.');
  const noteHtml = sanitizeNotebookHtml(rawHtml);
  const noteText = htmlToPlainText(noteHtml);
  const hasImage = /<img\b[^>]*\ssrc=/i.test(noteHtml);
  if (result === 'observation' && !noteText && !hasImage) throw invalid('An observation needs a note.');

  // DECISION: the screenshot is stored as a data URL in a text column, for consistency with
  // `evidenceImage` on bugs. Moving it to file storage (upload plugin) is a future improvement.
  let screenshot: string | null = null;
  if (data.screenshot !== undefined && data.screenshot !== null && data.screenshot !== '') {
    if (typeof data.screenshot !== 'string' || data.screenshot.length > MAX_SCREENSHOT) throw invalid('screenshot is too large or invalid.');
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(data.screenshot)) {
      throw invalid('screenshot must be a png, jpeg or webp data URL.');
    }
    screenshot = data.screenshot;
  }

  // The recording is stored like the screenshot (data URL in a text column). It is mutually
  // exclusive with the screenshot and does not replace the note. Whether the project allows it is
  // decided by the server (observation-source.recordingEnabled), never by the client.
  let recording: string | null = null;
  if (data.recording !== undefined && data.recording !== null && data.recording !== '') {
    if (options.recordingEnabled !== true) throw invalid('Screen recording is not enabled for this project.');
    if (typeof data.recording !== 'string' || data.recording.length > MAX_RECORDING) throw invalid('recording is too large or invalid.');
    const match = /^data:video\/(webm|mp4);base64,[A-Za-z0-9+/=]+$/.exec(data.recording);
    if (!match) throw invalid('recording must be a webm or mp4 data URL.');
    if (!recordingSignatureMatches(match[1], data.recording)) throw invalid('recording content does not match its declared type.');
    if (screenshot !== null) throw invalid('recording and screenshot cannot be sent together.');
    recording = data.recording;
  }

  const context = data.context === undefined || data.context === null ? null : sanitizeObservationContext(data.context);
  const page = (context?.page ?? {}) as { path?: string; module?: string };
  const app = (context?.app ?? {}) as { name?: string };

  return {
    reporterName, reporterEmail: email, reporterExternalId, result, category,
    noteHtml, noteText, screenshot, hasScreenshot: screenshot !== null, recording, hasRecording: recording !== null, context,
    route: page.path ? page.path.slice(0, 500) : null,
    module: page.module ? page.module.slice(0, 120) : null,
    sourceApp: app.name ? app.name.slice(0, 120) : null,
  };
}

// Status transition rule for PUT /observations/:documentId (pure for testing).
export function buildObservationUpdate(input: unknown, userId: number | string, now: Date = new Date()) {
  if (!isPlainObject(input)) throw invalid('Observation data is required.');
  const status = input.status;
  if (!(OBSERVATION_STATUSES as readonly unknown[]).includes(status)) {
    throw invalid('status must be pending, in_progress or resolved.');
  }

  let conclusion: string | null | undefined;
  if (input.conclusion !== undefined) {
    if (input.conclusion !== null && typeof input.conclusion !== 'string') throw invalid('conclusion must be text.');
    const text = typeof input.conclusion === 'string' ? input.conclusion.trim() : '';
    if (text.length > MAX_CONCLUSION) throw invalid('conclusion is too long (5000 characters maximum).');
    conclusion = text || null;
  }

  if (status === 'resolved') {
    if (!conclusion) throw invalid('A conclusion is required to resolve an observation.');
    return { status, conclusion, resolvedAt: now.toISOString(), resolvedBy: userId };
  }
  // Reopening keeps resolvedAt/resolvedBy: they record the last time it was attended.
  return { status, ...(conclusion !== undefined ? { conclusion } : {}) };
}
