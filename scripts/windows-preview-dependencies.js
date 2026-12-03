/** Build the complete lockfile dependency closure for the portable Windows preview. */
export const WINDOWS_PREVIEW_ROOTS = [
  'vite',
  'lightningcss',
  'lightningcss-win32-x64-msvc',
  'detect-libc',
  'picomatch',
  'postcss',
  'nanoid',
  'picocolors',
  'source-map-js',
  'rolldown',
  'fdir',
  'tinyglobby',
  '@oxc-project/types',
  '@rolldown/pluginutils',
  '@rolldown/binding-win32-x64-msvc',
  '@vitejs/plugin-react',
  '@tailwindcss/vite',
  '@tailwindcss/node',
  '@tailwindcss/oxide',
  '@tailwindcss/oxide-win32-x64-msvc',
  '@jridgewell/remapping',
  '@jridgewell/gen-mapping',
  '@jridgewell/trace-mapping',
  '@jridgewell/sourcemap-codec',
  'enhanced-resolve',
  'graceful-fs',
  'tapable',
  'jiti',
  'magic-string',
  'tailwindcss',
  'react',
  'react-dom',
  'lucide-react',
  'tsx',
  'esbuild',
  '@esbuild/win32-x64',
];

function packageKey(lock, parentKey, packageName) {
  let parent = parentKey;
  while (true) {
    const candidate = `${parent ? `${parent}/` : ''}node_modules/${packageName}`;
    if (lock.packages[candidate]) return candidate;
    const marker = parent.lastIndexOf('/node_modules/');
    if (marker >= 0) parent = parent.slice(0, marker);
    else if (parent.startsWith('node_modules/')) parent = '';
    else return null;
  }
}

function supportsTarget(pkg, os, cpu) {
  if (pkg.os && !pkg.os.includes(os) && !pkg.os.includes('any')) return false;
  if (pkg.cpu && !pkg.cpu.includes(cpu) && !pkg.cpu.includes('any')) return false;
  return true;
}

export function resolveWindowsPreviewDependencies(lock, { os = 'win32', cpu = 'x64' } = {}) {
  if (!lock?.packages || typeof lock.packages !== 'object') {
    throw new Error('A valid npm package-lock v2/v3 packages map is required.');
  }
  const included = new Set();
  const visiting = new Set();
  const visit = (key) => {
    if (included.has(key) || visiting.has(key)) return;
    const pkg = lock.packages[key];
    if (!pkg) throw new Error(`Lockfile package entry is missing: ${key}`);
    if (!supportsTarget(pkg, os, cpu)) return;
    visiting.add(key);
    for (const dependencyName of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) {
      const dependencyKey = packageKey(lock, key, dependencyName);
      if (!dependencyKey) {
        if (pkg.optionalDependencies?.[dependencyName]) continue;
        throw new Error(`Lockfile dependency is missing: ${key} -> ${dependencyName}`);
      }
      visit(dependencyKey);
    }
    visiting.delete(key);
    included.add(key);
  };

  for (const root of WINDOWS_PREVIEW_ROOTS) {
    const key = packageKey(lock, '', root);
    if (!key) throw new Error(`Required Windows preview dependency is not locked: ${root}`);
    visit(key);
  }
  return [...included].sort();
}
