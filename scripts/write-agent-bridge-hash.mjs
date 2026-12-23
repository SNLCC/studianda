import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const file = path.resolve('dist', 'agent-bridge.mjs');
const bytes = readFileSync(file);
const digest = createHash('sha256').update(bytes).digest('hex');
writeFileSync(file + '.sha256', digest + '  agent-bridge.mjs\n', 'utf8');
console.log('agent-bridge sha256 ' + digest);
