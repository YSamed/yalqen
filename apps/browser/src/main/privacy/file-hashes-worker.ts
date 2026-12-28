import { answerFromWorker } from '../app/worker-job.js';
import { hashFile } from './file-hashes.js';

void answerFromWorker(hashFile);
