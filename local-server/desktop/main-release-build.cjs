'use strict';

const { join } = require('node:path');
const { build } = require('../package.json');
const { version } = require('./package.json');

if (!process.env.CORNHILL_REVIEWED_ELECTRON_DIST) throw new Error('Supply the verified Electron 45.6.0 x64 runtime.');

module.exports = {
  ...build,
  electronDist: process.env.CORNHILL_REVIEWED_ELECTRON_DIST,
  directories: { ...build.directories, output: 'release/main-' + version + '-review' },
  extraResources: [{
    from: join(__dirname, '..', 'release', 'main-' + version + '-review', 'reviewed-backend'),
    to: 'reviewed-backend'
  }, { from: join(__dirname, '..', 'src'), to: 'update-runtime',
    filter: ['software-update.mjs','windows-validation-package.mjs','production-update-install.mjs',
      'update-recovery-journal.mjs','production-write-freeze.mjs','production-update-lifecycle.mjs',
      'offline-update-package.mjs','github-release-package.mjs'] }],
  publish: null,
  npmRebuild: false,
  win: { ...build.win, signAndEditExecutable: false }
};
