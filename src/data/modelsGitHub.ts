import { ModelDescriptor } from '../types';

/**
 * GitHub Models - Free AI prototyping tier
 * Docs: https://docs.github.com/github-models
 * Uses GitHub personal access token, no separate API key needed
 */

export const GITHUB_MODELS: ModelDescriptor[] = [
  {
    id: 'github-gpt-4o-mini',
    name: 'gpt-4o-mini',
    provider: 'GitHub Models',
    isLocal: false,
    isFree: true,
    hasKey: true,
    contextSize: '128k',
    category: 'text',
    capabilities: { tools: true, coder: true, vision: true },
    health: 'healthy',
    speed: '~100-150 tok/s',
    freeNotes: 'Free prototyping tier. Uses GitHub personal access token.',
    fitStatus: 'Cloud',
  },
  {
    id: 'github-llama-3.1-8b',
    name: 'Llama-3.1-8B-Instruct',
    provider: 'GitHub Models',
    isLocal: false,
    isFree: true,
    hasKey: true,
    contextSize: '128k',
    paramSize: '8B',
    category: 'text',
    capabilities: { tools: true, coder: true },
    health: 'healthy',
    speed: '~90-120 tok/s',
    freeNotes: 'Free tier for GitHub users. Great for prototyping.',
    fitStatus: 'Cloud',
  },
  {
    id: 'github-phi-3-medium',
    name: 'Phi-3-medium-128k-instruct',
    provider: 'GitHub Models',
    isLocal: false,
    isFree: true,
    hasKey: true,
    contextSize: '128k',
    paramSize: '14B',
    category: 'text',
    capabilities: { tools: true, coder: true },
    health: 'healthy',
    speed: '~100-130 tok/s',
    freeNotes: 'Microsoft Phi-3 via GitHub. Efficient reasoning model.',
    fitStatus: 'Cloud',
  },
  {
    id: 'github-mistral-large',
    name: 'Mistral-large',
    provider: 'GitHub Models',
    isLocal: false,
    isFree: true,
    hasKey: true,
    contextSize: '128k',
    category: 'text',
    capabilities: { tools: true, coder: true, thinking: true },
    health: 'healthy',
    speed: '~80-110 tok/s',
    freeNotes: 'Mistral flagship model via GitHub prototyping tier.',
    fitStatus: 'Cloud',
  },
];
