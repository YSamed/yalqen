import { answerFromWorker } from '../app/worker-job.js';
import { parseFilterLists } from './adblock-filters.js';

void answerFromWorker(parseFilterLists, (bytes) => [bytes.buffer as ArrayBuffer]);
