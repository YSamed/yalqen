import module from 'node:module';
import path from 'node:path';
import { app } from 'electron';

// Keeps V8's compiled main-process code on disk, so later launches skip compiling ~240 modules. Imported first by
// main.ts. It sits next to the launch settings, in the default user data folder, because a shared temp folder can
// belong to another user. A cache that cannot be opened only turns itself off. Node writes it on quit; a flush while
// the app runs would freeze every window for 60 ms or more after each update.
module.enableCompileCache?.(path.join(app.getPath('userData'), 'Compile Cache'));
