export type PreviewFingerprintNode = {
  path?: string;
  name?: string;
  content?: string;
  sizeBytes?: number;
  lastModified?: string | number;
  isDir?: boolean;
  children?: PreviewFingerprintNode[];
};

/**
 * Stable content fingerprint for the live preview refresh boundary.
 * Includes file paths and contents (not only the file count), so editing an
 * existing file always invalidates the preview even when the tree size stays
 * exactly the same. Sorting makes the result independent of tree ordering.
 */
export function createProjectPreviewFingerprint(nodes: PreviewFingerprintNode[]): string {
  const files: Array<{ path: string; content: string; size: number; modified: string }> = [];
  const visit = (entries: PreviewFingerprintNode[], parent = '') => {
    for (const entry of entries) {
      const name = String(entry.path || entry.name || '').replace(/\\/g, '/');
      const filePath = name.includes('/') || !parent ? name : `${parent}/${name}`;
      if (Array.isArray(entry.children)) {
        visit(entry.children, filePath);
      } else if (!entry.isDir) {
        const content = typeof entry.content === 'string' ? entry.content : '';
        files.push({
          path: filePath,
          content,
          size: Number(entry.sizeBytes) || content.length,
          modified: String(entry.lastModified ?? ''),
        });
      }
    }
  };
  visit(nodes);
  files.sort((a, b) => a.path.localeCompare(b.path));

  // Two independent 32-bit FNV-style accumulators avoid retaining a second
  // copy of every source file in the React component's dependency list.
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  const feed = (value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index);
      first = Math.imul(first ^ code, 0x01000193);
      second = Math.imul(second ^ code, 0x85ebca6b);
    }
    first = Math.imul(first ^ 0xff, 0x01000193);
    second = Math.imul(second ^ 0xff, 0xc2b2ae35);
  };

  for (const file of files) {
    feed(file.path);
    feed(String(file.size));
    feed(file.modified);
    feed(file.content);
  }
  return `${files.length}:${(first >>> 0).toString(16)}:${(second >>> 0).toString(16)}`;
}
