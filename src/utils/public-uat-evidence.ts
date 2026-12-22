import { errors } from '@strapi/utils';

// Limits for the public UAT endpoint (auth: false, used by external people).
// The client accepts embedded images up to 4 MB, which is about 5.6 M characters in base64, and the
// JSON body is already capped at 10 MB in config/middlewares.ts. These limits sit between both.
export const MAX_PUBLIC_UAT_NOTES_LENGTH = 9_000_000;
export const MAX_PUBLIC_UAT_EVIDENCE_IMAGE_LENGTH = 6_000_000;
const MAX_EVIDENCE_URL_LENGTH = 2048;

const invalid = (message: string) => new errors.ValidationError(message);

const IMAGE_DATA_URL = /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/;
const FORBIDDEN_URL_CHARS = /[\s"'`<>\u0000-\u001f\u007f]/;

// Only validates; the HTML of the notes is never rewritten here (the client compares it after saving).
export function validatePublicUatNotes(value: unknown): string | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'string') throw invalid('notes must be a string.');
  if (value.length > MAX_PUBLIC_UAT_NOTES_LENGTH) throw invalid('notes is too long.');
  return value;
}

export function validatePublicUatEvidenceImage(value: unknown): string | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'string') throw invalid('evidenceImage must be a string.');
  if (value.length > MAX_PUBLIC_UAT_EVIDENCE_IMAGE_LENGTH) throw invalid('evidenceImage is too long.');

  const image = value.trim();
  if (!image) return null;
  if (IMAGE_DATA_URL.test(image)) return image;

  const notAllowed = () => invalid('evidenceImage must be an image data URL or an https URL.');
  if (image.length > MAX_EVIDENCE_URL_LENGTH) {
    if (/^https:/i.test(image)) throw invalid('evidenceImage is too long.');
    throw notAllowed();
  }
  if (FORBIDDEN_URL_CHARS.test(value.trim())) throw notAllowed();

  let url: URL;
  try {
    url = new URL(image);
  } catch {
    throw notAllowed();
  }
  if (url.protocol !== 'https:' || url.username || url.password) throw notAllowed();
  return image;
}
