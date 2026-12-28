import { answerFromWorker } from '../app/worker-job.js';
import { encodePng, type Picture } from './png-encoder.js';

void answerFromWorker(
  (picture: Picture) => new Uint8Array(encodePng(picture)),
  (png) => [png.buffer],
);
