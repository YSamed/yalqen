import { parentPort, Worker, workerData, type Transferable } from 'node:worker_threads';

type Answer<Result> = { result: Result } | { error: string };

/** Runs one heavy job in a worker so the windows keep responding; `here` does the job when the worker cannot run. */
export async function runInWorker<Input, Result>(
  file: string,
  input: Input,
  here: () => Result | Promise<Result>,
  transfer: Transferable[] = [],
): Promise<Result> {
  const answer = await new Promise<Answer<Result> | null>((resolve) => {
    const worker = new Worker(file, { workerData: input, transferList: transfer });
    worker.once('message', resolve);
    worker.once('error', () => resolve(null));
    worker.once('exit', () => resolve(null));
  }).catch(() => null);
  if (!answer) return here();
  if ('error' in answer) throw new Error(answer.error);
  return answer.result;
}

/** The worker's side of `runInWorker`: does the job once and answers with its result or its error message. */
export async function answerFromWorker<Input, Result>(
  work: (input: Input) => Result | Promise<Result>,
  transferOf: (result: Result) => Transferable[] = () => [],
): Promise<void> {
  try {
    const result = await work(workerData as Input);
    parentPort?.postMessage({ result }, transferOf(result));
  } catch (error) {
    parentPort?.postMessage({ error: (error as Error).message });
  }
}
