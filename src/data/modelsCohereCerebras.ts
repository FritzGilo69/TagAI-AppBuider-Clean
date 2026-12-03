import { ModelDescriptor } from '../types';

/**
 * Cohere - Free trial tier (1,000 calls/month, non-commercial)
 * Docs: https://docs.cohere.com/
 */

export const COHERE_MODELS: ModelDescriptor[] = [
  {
    id: 'cohere-command-r',
    name: 'command-r',
    provider: 'Cohere',
    isLocal: false,
    isFree: true,
    hasKey: true,
    contextSize: '128k',
    paramSize: '35B',
    category: 'text',
    capabilities: { tools: true, coder: true },
    health: 'healthy',
    speed: '~100-140 tok/s',
    freeNotes: 'Trial key: 1,000 calls/month (non-commercial use).',
    fitStatus: 'Cloud',
  },
  {
    id: 'cohere-command-r-plus',
    name: 'command-r-plus',
    provider: 'Cohere',
    isLocal: false,
    isFree: true,
    hasKey: true,
    contextSize: '128k',
    paramSize: '104B',
    category: 'text',
    capabilities: { tools: true, coder: true, thinking: true },
    health: 'healthy',
    speed: '~80-120 tok/s',
    freeNotes: 'Premium model on trial tier. 1K calls/month limit.',
    fitStatus: 'Cloud',
  },
];

/**
 * Cerebras - Extremely fast inference (free tier)
 * Docs: https://cerebras.ai/
 */

export const CEREBRAS_MODELS: ModelDescriptor[] = [
  {
    id: 'cerebras-llama-3.1-8b',
    name: 'llama3.1-8b',
    provider: 'Cerebras',
    isLocal: false,
    isFree: true,
    hasKey: true,
    contextSize: '128k',
    paramSize: '8B',
    category: 'text',
    capabilities: { tools: true, coder: true },
    health: 'healthy',
    isFavorite: true,
    speed: '~300-500 tok/s',
    freeNotes: 'Extremely fast! 30 req/min free tier. World record speeds.',
    fitStatus: 'Cloud',
  },
  {
    id: 'cerebras-llama-3.1-70b',
    name: 'llama3.1-70b',
    provider: 'Cerebras',
    isLocal: false,
    isFree: true,
    hasKey: true,
    contextSize: '128k',
    paramSize: '70B',
    category: 'text',
    capabilities: { tools: true, coder: true, thinking: true },
    health: 'healthy',
    isFavorite: true,
    speed: '~350-600 tok/s',
    freeNotes: '70B model at 500+ tok/s! 30 requests/min free.',
    fitStatus: 'Cloud',
  },
];
