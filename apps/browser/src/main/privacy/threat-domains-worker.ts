import { answerFromWorker } from '../app/worker-job.js';
import { normalizeThreatDomains } from './threat-domains.js';

void answerFromWorker(
  (bytes: Uint8Array) => normalizeThreatDomains(Buffer.from(bytes).toString('utf8')),
  ({ starts }) => [starts.buffer],
);
