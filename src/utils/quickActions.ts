import type { QuickActionMode, QuickActionSettings, WorkspaceKind } from '../types';

export interface QuickActionDefinition {
  label: string;
  prompt: string;
  keywords: string[];
}

const ACTIONS: Record<'project' | 'chat' | 'image' | 'video' | 'music', QuickActionDefinition[]> = {
  project: [
    { label: 'Add themes and a theme switcher', prompt: 'Add light, dark, and silver themes with a visible theme switcher.', keywords: ['theme', 'dark', 'light', 'silver', 'style', 'color'] },
    { label: 'Add search and filters', prompt: 'Add fast search, filters, sorting, and empty states for the main records.', keywords: ['search', 'filter', 'records', 'list', 'data', 'catalog'] },
    { label: 'Make the layout responsive', prompt: 'Make the app responsive for phone, tablet, desktop, and Windows preview sizes.', keywords: ['mobile', 'phone', 'desktop', 'responsive', 'windows', 'layout'] },
    { label: 'Add a real empty state', prompt: 'Add a helpful empty state with a clear primary action and sample data option.', keywords: ['empty', 'state', 'onboarding', 'start'] },
    { label: 'Create a restore checkpoint', prompt: 'Create a restore checkpoint before the next code change.', keywords: ['checkpoint', 'restore', 'version', 'revert', 'safe'] },
    { label: 'Prepare the Windows installer', prompt: 'Prepare and verify the native Windows EXE packaging files.', keywords: ['windows', 'exe', 'installer', 'desktop', 'electron'] },
  ],
  chat: [
    { label: 'Explain it simply', prompt: 'Explain that in plain language with a short example.', keywords: ['explain', 'simple', 'learn', 'concept'] },
    { label: 'Show a practical example', prompt: 'Show a practical example and walk through the important steps.', keywords: ['example', 'code', 'implementation', 'how'] },
    { label: 'Compare the tradeoffs', prompt: 'Compare the main approaches in a concise table and explain the tradeoffs.', keywords: ['compare', 'tradeoff', 'difference', 'versus', 'vs'] },
    { label: 'Check edge cases', prompt: 'Identify the important edge cases, failure modes, and how to handle them.', keywords: ['edge', 'failure', 'risk', 'debug', 'test'] },
    { label: 'Summarize the answer', prompt: 'Summarize the key points and give me the recommended next step.', keywords: ['summary', 'summarize', 'next', 'recap'] },
  ],
  image: [
    { label: 'Improve the lighting', prompt: 'Improve the lighting with natural shadows, depth, and controlled highlights.', keywords: ['light', 'lighting', 'shadow', 'studio', 'cinematic'] },
    { label: 'Try a square composition', prompt: 'Recompose this as a balanced 1:1 square image.', keywords: ['square', '1:1', 'composition', 'social'] },
    { label: 'Add fine detail', prompt: 'Enhance material texture, fine details, and realistic surface response.', keywords: ['detail', 'texture', 'macro', 'realistic', 'material'] },
    { label: 'Try a premium style', prompt: 'Render a premium editorial version with refined colors and restrained typography.', keywords: ['premium', 'editorial', 'luxury', 'brand'] },
    { label: 'Make it more dramatic', prompt: 'Make the image more dramatic with stronger contrast and a cinematic atmosphere.', keywords: ['dramatic', 'contrast', 'cinematic', 'mood'] },
  ],
  video: [
    { label: 'Add a smoother camera move', prompt: 'Refine the video with a slower, smoother camera movement and a clean ending.', keywords: ['camera', 'move', 'motion', 'smooth', 'orbit', 'drone'] },
    { label: 'Create a 3-shot storyboard', prompt: 'Create a clear three-shot storyboard with setup, action, and reveal beats.', keywords: ['storyboard', 'shot', 'scene', 'sequence'] },
    { label: 'Make it more cinematic', prompt: 'Make the sequence more cinematic with richer lighting, depth, and motion blur.', keywords: ['cinematic', 'lighting', 'depth', 'film'] },
    { label: 'Change the duration', prompt: 'Change the duration to 8 seconds while keeping the motion coherent.', keywords: ['duration', 'seconds', 'timing', 'length'] },
    { label: 'Add sound direction', prompt: 'Add a sound design direction with ambience, transitions, and a clear final beat.', keywords: ['sound', 'audio', 'music', 'foley'] },
  ],
  music: [
    { label: 'Create a stronger hook', prompt: 'Create a stronger opening hook that establishes the mood in the first few seconds.', keywords: ['hook', 'opening', 'intro', 'mood'] },
    { label: 'Add a contrasting section', prompt: 'Add a contrasting bridge or breakdown while keeping the main theme recognizable.', keywords: ['bridge', 'breakdown', 'contrast', 'section'] },
    { label: 'Shape the arrangement', prompt: 'Shape the arrangement with a clear intro, build, climax, and satisfying outro.', keywords: ['arrangement', 'intro', 'build', 'outro'] },
    { label: 'Suggest sound design', prompt: 'Suggest complementary textures, ambience, and transition sound design for this track.', keywords: ['sound', 'texture', 'ambience', 'transition'] },
    { label: 'Make it more cinematic', prompt: 'Make the composition more cinematic with dynamic tension, depth, and a memorable final beat.', keywords: ['cinematic', 'tension', 'depth', 'film'] },
  ],
};

const hash = (value: string) => Array.from(value).reduce((total, char) => ((total * 31) + char.charCodeAt(0)) >>> 0, 7);

export function getContextualQuickActions(
  workspace: WorkspaceKind,
  topic: string,
  settings: QuickActionSettings,
  seed = ''
): QuickActionDefinition[] {
  if (!settings.enabled) return [];
  const pool = ACTIONS[workspace as 'project' | 'chat' | 'image' | 'video' | 'music'] || ACTIONS.chat;
  const words = topic.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2);
  const ranked = pool
    .map((action, index) => ({ action, index, score: action.keywords.reduce((score, keyword) => score + (words.includes(keyword) ? 3 : topic.toLowerCase().includes(keyword) ? 1 : 0), 0) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const matching = ranked.filter((item) => item.score > 0);
  const fallback = ranked.filter((item) => item.score === 0);
  const relevant = matching.length > 0 ? matching.concat(fallback) : ranked;
  const count = Math.max(1, Math.min(settings.count, relevant.length));
  if (settings.mode === 'random-related') {
    // Rotate only the closest matches first. Unrelated fallbacks remain behind
    // the contextual suggestions, even when the user enables random rotation.
    const source = matching.length > 0 ? matching : relevant;
    const offset = hash(`${workspace}:${topic}:${seed}`) % source.length;
    const rotated = source.slice(offset).concat(source.slice(0, offset));
    return rotated.concat(matching.length > 0 ? fallback : []).slice(0, count).map((item) => item.action);
  }
  return relevant.slice(0, count).map((item) => item.action);
}

export const defaultQuickActionSettings: QuickActionSettings = {
  enabled: true,
  mode: 'random-related' as QuickActionMode,
  count: 4,
  showOnEmptyWorkspace: true,
};
