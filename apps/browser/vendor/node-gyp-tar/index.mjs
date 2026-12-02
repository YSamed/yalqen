import { extract as extractTar } from 'tar';

// shortcut: covers only node-gyp's tar.extract calls; remove with the override once nodejs/node-gyp#3396 is released.
export const extract = (options) => (options.file ? extractTar(options) : (input) => extractTar({ ...options, input }));
