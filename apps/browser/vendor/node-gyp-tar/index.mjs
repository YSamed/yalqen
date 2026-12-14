import { extract as extractTar } from 'tar';

// shortcut: covers only node-gyp's tar.extract calls. node-gyp 13 moved to tar 8, but @electron/rebuild 4.2.1 still
// requires node-gyp ^12 (tar ^7), so remove this and its override once @electron/rebuild accepts node-gyp 13.
export const extract = (options) => (options.file ? extractTar(options) : (input) => extractTar({ ...options, input }));
