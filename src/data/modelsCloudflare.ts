import { ModelDescriptor } from '../types';

/**
 * Cloudflare Workers AI models
 * Free tier: 10,000 Neurons per day (resets daily at 00:00 UTC)
 * Docs: https://developers.cloudflare.com/workers-ai/
 */

export const CLOUDFLARE_MODELS: ModelDescriptor[] = [
  {
    id: 'cf-llama-3.1-8b-instruct',
    name: '@cf/meta/llama-3.1-8b-instruct',
    provider: 'Cloudflare Workers AI',
    isLocal: false,
    isFree: true,
    hasKey: true,
    contextSize: '128k',
    paramSize: '8B',
    category: 'text',
    capabilities: { tools: true, coder: true },
    health: 'healthy',
    speed: '~80-100 tok/s',
    freeNotes: '10,000 free Neurons/day. Runs on Cloudflare edge network.',
    fitStatus: 'Cloud',
  },
  {
    id: 'cf-qwen2.5-14b-instruct',
    name: '@cf/qwen/qwen2.5-14b-instruct-awq',
    provider: 'Cloudflare Workers AI',
    isLocal: false,
    isFree: true,
    hasKey: true,
    contextSize: '32k',
    paramSize: '14B',
    category: 'text',
    capabilities: { tools: true, coder: true },
    health: 'healthy',
    speed: '~70-90 tok/s',
    freeNotes: '10K Neurons/day free tier. Excellent coding model.',
    fitStatus: 'Cloud',
  },
  {
    id: 'cf-mistral-7b-instruct',
    name: '@cf/mistral/mistral-7b-instruct-v0.1',
    provider: 'Cloudflare Workers AI',
    isLocal: false,
    isFree: true,
    hasKey: true,
    contextSize: '32k',
    paramSize: '7B',
    category: 'text',
    capabilities: { tools: true },
    health: 'healthy',
    speed: '~85-105 tok/s',
    freeNotes: 'Fast edge inference with daily free allowance.',
    fitStatus: 'Cloud',
  },
  {
    id: 'cf-deepseek-coder',
    name: '@cf/deepseek-ai/deepseek-coder-6.7b-instruct-awq',
    provider: 'Cloudflare Workers AI',
    isLocal: false,
    isFree: true,
    hasKey: true,
    contextSize: '16k',
    paramSize: '6.7B',
    category: 'text',
    capabilities: { coder: true, tools: true },
    health: 'healthy',
    speed: '~90-110 tok/s',
    freeNotes: 'Specialized coding model on Cloudflare edge.',
    fitStatus: 'Cloud',
  },
];
