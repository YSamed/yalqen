import { setLocale, type Locale } from '../../shared/i18n.js';
import { answerFromWorker } from '../app/worker-job.js';
import { extractZip } from './zip.js';

void answerFromWorker(({ zip, destination, locale }: { zip: Uint8Array; destination: string; locale: Locale }) => {
  // A worker has its own copy of the translations, and its error messages reach the user.
  setLocale(locale);
  extractZip(Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength), destination);
});
