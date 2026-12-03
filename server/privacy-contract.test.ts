import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const server = fs.readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const launcher = fs.readFileSync(new URL('../native/windows-launcher.cjs', import.meta.url), 'utf8');

test('persistent launcher diagnostics never log raw chat prompts or model responses', () => {
  assert.match(launcher, /appendFileSync\(logPath/);
  assert.match(launcher, /serverProcess\.stdout\.on\('data'/);
  assert.match(server, /messageLength: cleanMsg\.length/);
  assert.match(server, /characterCount: textOutput\.length/);
  assert.doesNotMatch(server, /console\.log\('\[server\] \/api\/chat:',\s*\{\s*message:\s*cleanMsg/);
  assert.doesNotMatch(server, /console\.log\('\[server\] Gemini response:',\s*textOutput/);
});
