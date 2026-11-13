import { Injectable, type ArgumentMetadata, type PipeTransform } from '@nestjs/common';

// SPEC.md §5.4 (ALCOA+ "Original", "Accurate"): the file name recorded for an upload must be the
// name the user actually uploaded. Browsers send multipart file names as UTF-8, but multer (busboy
// with no defParamCharset) hands them back byte-for-byte as Latin-1, so "प्रमाणपत्र.pdf" was being
// stored as "à¤ªà¥...pdf". This global pipe re-decodes every uploaded file's `originalname` once,
// after multer has run and before any controller sees it.

const DECODED = Symbol('pharmaqms.fileNameDecoded');

interface UploadedFileLike {
  originalname: string;
  buffer?: unknown;
  [DECODED]?: true;
}

export function decodeMultipartFileName(name: string): string {
  const codes = Array.from(name, (char) => char.codePointAt(0) ?? 0);
  if (codes.every((code) => code < 0x80)) return name; // plain ASCII — nothing to do
  if (codes.some((code) => code > 0xff)) return name; // already real Unicode
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('�') ? name : decoded; // not valid UTF-8 bytes: keep as received
}

function isUploadedFile(value: unknown): value is UploadedFileLike {
  return typeof value === 'object' && value !== null && typeof (value as UploadedFileLike).originalname === 'string' && 'buffer' in value;
}

function fix(file: UploadedFileLike): void {
  if (file[DECODED]) return;
  file.originalname = decodeMultipartFileName(file.originalname);
  file[DECODED] = true;
}

@Injectable()
export class Utf8FileNamesPipe implements PipeTransform {
  // Decides by the value's shape (multer file objects), not the param type, so it covers
  // @UploadedFile(), @UploadedFiles() and FileFieldsInterceptor records alike; anything else is
  // returned untouched.
  transform(value: unknown, _metadata: ArgumentMetadata): unknown {
    if (value === null || typeof value !== 'object') return value;
    if (isUploadedFile(value)) {
      fix(value);
    } else if (Array.isArray(value)) {
      value.filter(isUploadedFile).forEach(fix);
    } else {
      // FileFieldsInterceptor: { fieldName: File[] }
      for (const entry of Object.values(value as Record<string, unknown>)) {
        if (Array.isArray(entry)) entry.filter(isUploadedFile).forEach(fix);
      }
    }
    return value;
  }
}
