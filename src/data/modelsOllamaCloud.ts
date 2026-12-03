import { ModelDescriptor } from '../types';

/**
 * Ollama Cloud models.
 *
 * These run on ollama.com instead of the local daemon, so they are addressed
 * with an OLLAMA_API_KEY and the direct cloud API (`https://ollama.com/api`).
 * The catalog below mirrors `https://ollama.com/api/tags`; models are called
 * with the exact name returned by that endpoint (no `:cloud` suffix).
 *
 * Every entry is marked `isFree` because TagAI only offers cost-free operation;
 * Ollama Cloud usage follows the account's plan (free tier, credits, or paid). A
 * key is always required.
 */
type OllamaCloudSpec = {
  id: string;
  contextSize: string;
  paramSize?: string;
  capabilities: ModelDescriptor['capabilities'];
  isFavorite?: boolean;
  speed?: string;
};

const OLLAMA_CLOUD_SPECS: OllamaCloudSpec[] = [
  {
    id: 'gpt-oss:120b',
    contextSize: '131k',
    paramSize: '120B',
    capabilities: { thinking: true, tools: true, coder: true },
    isFavorite: true,
    speed: 'Cloud',
  },
  {
    id: 'gpt-oss:20b',
    contextSize: '131k',
    paramSize: '20B',
    capabilities: { thinking: true, tools: true, coder: true },
    speed: 'Cloud',
  },
  {
    id: 'deepseek-v4.1-flash',
    contextSize: '128k',
    paramSize: 'V4.1 Flash',
    capabilities: { thinking: true, tools: true, coder: true, vision: true },
    isFavorite: true,
    speed: 'Cloud',
  },
  {
    id: 'deepseek-v4.1-flash:1017',
    contextSize: '128k',
    paramSize: 'V4.1 Flash',
    capabilities: { thinking: true, tools: true, coder: true, vision: true },
    speed: 'Cloud',
  },
  {
    id: 'deepseek-v4-pro:0813',
    contextSize: '128k',
    paramSize: 'V4 Pro',
    capabilities: { thinking: true, tools: true, coder: true },
    speed: 'Cloud',
  },
  {
    id: 'kimi-k3',
    contextSize: '256k',
    paramSize: 'K3',
    capabilities: { thinking: true, tools: true, coder: true, vision: true },
    isFavorite: true,
    speed: 'Cloud',
  },
  {
    id: 'kimi-k3.1-pro',
    contextSize: '256k',
    paramSize: 'K3.1 Pro',
    capabilities: { thinking: true, tools: true, coder: true, vision: true },
    speed: 'Cloud',
  },
  {
    id: 'kimi-k2.7-code',
    contextSize: '256k',
    paramSize: 'K2.7 Code',
    capabilities: { thinking: true, tools: true, coder: true, vision: true },
    speed: 'Cloud',
  },
  {
    id: 'kimi-k2.6',
    contextSize: '256k',
    paramSize: 'K2.6',
    capabilities: { thinking: true, tools: true, coder: true, vision: true },
    speed: 'Cloud',
  },
  {
    id: 'glm-5.3',
    contextSize: '200k',
    paramSize: 'GLM-5.3',
    capabilities: { thinking: true, tools: true, coder: true },
    speed: 'Cloud',
  },
  {
    id: 'glm-5.3-flash',
    contextSize: '128k',
    paramSize: 'GLM-5.3 Flash',
    capabilities: { thinking: true, tools: true, coder: true, vision: true },
    speed: 'Cloud',
  },
  {
    id: 'glm-5.2',
    contextSize: '200k',
    paramSize: 'GLM-5.2',
    capabilities: { thinking: true, tools: true, coder: true },
    speed: 'Cloud',
  },
  {
    id: 'gemma4:31b',
    contextSize: '128k',
    paramSize: '31B',
    capabilities: { thinking: true, tools: true, vision: true },
    speed: 'Cloud',
  },
  {
    id: 'mistral-large-4',
    contextSize: '128k',
    paramSize: 'Large 4',
    capabilities: { thinking: true, tools: true, vision: true },
    speed: 'Cloud',
  },
  {
    id: 'minimax-m3',
    contextSize: '200k',
    paramSize: 'M3',
    capabilities: { thinking: true, tools: true, coder: true, vision: true },
    speed: 'Cloud',
  },
  {
    id: 'minimax-m3.1-flash',
    contextSize: '200k',
    paramSize: 'M3.1 Flash',
    capabilities: { thinking: true, tools: true, coder: true, vision: true },
    speed: 'Cloud',
  },
  {
    id: 'mimo-v2.6-pro',
    contextSize: '256k',
    paramSize: 'V2.6 Pro',
    capabilities: { thinking: true, tools: true, coder: true, vision: true },
    speed: 'Cloud',
  },
  {
    id: 'mimo-v2.6-flash',
    contextSize: '256k',
    paramSize: 'V2.6 Flash',
    capabilities: { thinking: true, tools: true, coder: true, vision: true },
    speed: 'Cloud',
  },
  {
    id: 'nemotron-3-ultra',
    contextSize: '128k',
    paramSize: 'Ultra',
    capabilities: { thinking: true, tools: true, coder: true },
    speed: 'Cloud',
  },
  {
    id: 'nemotron-3-super',
    contextSize: '128k',
    paramSize: 'Super',
    capabilities: { thinking: true, tools: true, coder: true },
    speed: 'Cloud',
  },
  {
    id: 'muse-spark-open',
    contextSize: '128k',
    paramSize: 'Spark',
    capabilities: { thinking: true, tools: true, coder: true, vision: true },
    speed: 'Cloud',
  },
  {
    id: 'inkling-2-small',
    contextSize: '128k',
    paramSize: 'Small',
    capabilities: { thinking: true, tools: true, vision: true },
    speed: 'Cloud',
  },
  {
    id: 'beam',
    contextSize: '128k',
    paramSize: 'Stealth',
    capabilities: { thinking: true, tools: true },
    speed: 'Cloud',
  },
];

export const OLLAMA_CLOUD_MODELS: ModelDescriptor[] = OLLAMA_CLOUD_SPECS.map((spec) => ({
  id: spec.id,
  name: spec.id,
  provider: 'Ollama Cloud',
  isLocal: false,
  isFree: true,
  hasKey: true,
  noKeyNeeded: false,
  contextSize: spec.contextSize,
  paramSize: spec.paramSize,
  category: 'text',
  capabilities: spec.capabilities,
  health: 'healthy',
  isFavorite: spec.isFavorite,
  speed: spec.speed,
  freeNotes: 'Ollama Cloud model. Requires OLLAMA_API_KEY; usage follows your Ollama plan limits.',
  fitStatus: 'Cloud',
}));
