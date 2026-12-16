#!/usr/bin/env node
import { main } from '../src/main.js';

main(process.argv.slice(2)).catch((e) => {
  process.stderr.write(`ase: ${e?.stack || e}\n`);
  process.exit(1);
});
