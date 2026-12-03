import { ModelDescriptor } from '../types';
import { LOCAL_MODELS } from './modelsLocal';
import { OLLAMA_CLOUD_MODELS } from './modelsOllamaCloud';
import { CLOUD_MODELS } from './modelsCloud';

export const ALL_MODELS: ModelDescriptor[] = [
  ...LOCAL_MODELS,
  ...OLLAMA_CLOUD_MODELS,
  ...CLOUD_MODELS,
];

export { LOCAL_MODELS } from './modelsLocal';
export { OLLAMA_CLOUD_MODELS } from './modelsOllamaCloud';
export { CLOUD_MODELS } from './modelsCloud';
