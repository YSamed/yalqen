import module from 'node:module';
import path from 'node:path';
import { app } from 'electron';

const FLUSH_AFTER_MS = 10_000;

// Keeps V8's compiled main-process code on disk, so later launches skip compiling ~240 modules. Imported first by
// main.ts. It sits next to the launch settings, in the default user data folder, because a shared temp folder can
// belong to another user. A cache that cannot be opened only turns itself off.
const result = module.enableCompileCache?.(path.join(app.getPath('userData'), 'Compile Cache'));
if (result?.status === module.constants.compileCacheStatus.ENABLED)
  setTimeout(() => module.flushCompileCache?.(), FLUSH_AFTER_MS).unref();
