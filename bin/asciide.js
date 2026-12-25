#!/usr/bin/env node
// Kept to old JavaScript on purpose: it must run on any Node to say which one is needed.
var major = parseInt(process.versions.node.split('.')[0], 10);
if (major < 20) {
  process.stderr.write(
    'acd: Asciide needs Node.js 20 or newer, and this is Node ' + process.versions.node + '.\n' +
      '     Install a newer one from https://nodejs.org (on Ubuntu, "apt install nodejs" is too old).\n'
  );
  process.exit(1);
}

import('../src/main.js')
  .then(function (m) { return m.main(process.argv.slice(2)); })
  .catch(function (e) {
    process.stderr.write('acd: ' + ((e && e.stack) || e) + '\n');
    process.exit(1);
  });
