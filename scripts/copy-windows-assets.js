import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = path.join(projectRoot, 'dist', 'assets');
const targetDir = path.join(projectRoot, 'dist', 'TagAI-Windows', 'assets');

// Fail closed: never turn a missing/empty Vite output into a seemingly valid
// Windows package. Validate before deleting the previous packaged assets.
if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
  throw new Error(`Vite asset directory is missing: ${sourceDir}. Run npm run build first.`);
}
const assetFiles = [];
function collectFiles(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) collectFiles(fullPath);
    else if (entry.isFile()) assetFiles.push(fullPath);
    else throw new Error(`Unsupported Vite asset entry: ${fullPath}`);
  }
}
collectFiles(sourceDir);
if (assetFiles.length === 0) {
  throw new Error(`Vite asset directory is empty: ${sourceDir}`);
}
// Make the packaged asset directory an exact mirror; remove stale hashes.
if (fs.existsSync(targetDir)) fs.rmSync(targetDir, { recursive: true, force: true });
fs.mkdirSync(path.dirname(targetDir), { recursive: true });
fs.cpSync(sourceDir, targetDir, { recursive: true, errorOnExist: true, force: false });
for (const sourceFile of assetFiles) {
  const relative = path.relative(sourceDir, sourceFile);
  const copiedFile = path.join(targetDir, relative);
  const sourceHash = crypto.createHash('sha256').update(fs.readFileSync(sourceFile)).digest('hex');
  const copiedHash = fs.existsSync(copiedFile) ? crypto.createHash('sha256').update(fs.readFileSync(copiedFile)).digest('hex') : '';
  if (sourceHash !== copiedHash) {
    throw new Error(`Frontend asset copy verification failed: ${relative}`);
  }
}
console.log(`[OK] Copied and verified ${assetFiles.length} frontend assets to ${targetDir}`);
