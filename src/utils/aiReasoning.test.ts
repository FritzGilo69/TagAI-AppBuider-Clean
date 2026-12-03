import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateMathExpression,
  extractCodeBlock,
  generateLocalReasoning,
  extractThinking,
} from './aiReasoning.ts';

test('evaluateMathExpression correctly evaluates arithmetic expressions', () => {
  const res1 = evaluateMathExpression('what is 25 * 14?');
  assert.ok(res1);
  assert.equal(res1.result, 350);

  const res2 = evaluateMathExpression('calculate 100 / 4 + 7');
  assert.ok(res2);
  assert.equal(res2.result, 32);

  const res3 = evaluateMathExpression('2^8');
  assert.ok(res3);
  assert.equal(res3.result, 256);

  const res4 = evaluateMathExpression('not a math question');
  assert.equal(res4, null);

  assert.equal(evaluateMathExpression('2^3^2')?.result, 512);
  assert.equal(evaluateMathExpression('-(2 + 3) * 4')?.result, -20);
  assert.equal(evaluateMathExpression('1 / 0'), null);
  assert.equal(evaluateMathExpression('2 ** 8'), null);
  assert.equal(evaluateMathExpression('1; process.exit()'), null);
  assert.equal(evaluateMathExpression('9 ** 999999'), null);
});

test('extractCodeBlock extracts language and code correctly', () => {
  const md = 'Here is code:\n```python\nprint("hello")\n```\nDone.';
  const extracted = extractCodeBlock(md);
  assert.ok(extracted);
  assert.equal(extracted.language, 'python');
  assert.equal(extracted.code, 'print("hello")');
  assert.equal(extracted.filename, 'main.py');
});

test('generateLocalReasoning explains why the sky is blue accurately', () => {
  const response = generateLocalReasoning('Why is the sky blue?');
  assert.ok(response.text.includes('Rayleigh scattering'));
  assert.ok(response.text.includes('nitrogen'));
  assert.ok(response.text.includes('wavelength'));
  assert.ok(response.thought.length > 0);
  assert.equal(response.modelName, 'llama3.2:3b');
});

test('generateLocalReasoning explains Raft leader election accurately', () => {
  const response = generateLocalReasoning('Explain Raft consensus leader election');
  assert.ok(response.text.includes('Follower'));
  assert.ok(response.text.includes('Candidate'));
  assert.ok(response.text.includes('Leader'));
  assert.ok(response.text.includes('timeout'));
  assert.ok(response.text.includes('Quorum'));
});

test('generateLocalReasoning explains Quicksort complexity and provides code', () => {
  const response = generateLocalReasoning('Compare average and worst-case complexities of Quicksort');
  assert.ok(response.text.includes('Quicksort'));
  assert.ok(response.text.includes('Worst Case'));
  assert.ok(response.codeBlock);
  assert.equal(response.codeBlock.language, 'typescript');
  assert.ok(response.codeBlock.code.includes('quickSort'));
});

test('generateLocalReasoning explains TCP vs UDP accurately', () => {
  const response = generateLocalReasoning('What is the difference between TCP and UDP?');
  assert.ok(response.text.includes('Connection-oriented'));
  assert.ok(response.text.includes('Handshake'));
  assert.ok(response.text.includes('UDP'));
});

test('generateLocalReasoning sorts python dictionary by value with code block', () => {
  const response = generateLocalReasoning('How do I sort a dictionary by value in Python?');
  assert.ok(response.text.includes('sorted('));
  assert.ok(response.codeBlock);
  assert.equal(response.codeBlock.language, 'python');
  assert.ok(response.codeBlock.code.includes('sorted('));
});

test('generateLocalReasoning evaluates math directly in answer', () => {
  const response = generateLocalReasoning('What is 25 * 14?');
  assert.ok(response.text.includes('350'));
  assert.ok(response.thought.includes('350'));
});

// Image Workspace Tests
import {
  isImageGenerationRequest,
  generateImageReasoning,
  isVideoGenerationRequest,
  generateVideoReasoning,
} from './aiReasoning.ts';

test('isImageGenerationRequest differentiates conceptual questions from art prompts', () => {
  assert.equal(isImageGenerationRequest('What is CFG scale in diffusion models?'), false);
  assert.equal(isImageGenerationRequest('Explain difference between Euler and DPM++ samplers'), false);
  assert.equal(isImageGenerationRequest('How do negative prompts work?'), false);
  assert.equal(isImageGenerationRequest('Why do AI models struggle with hands?'), false);

  assert.equal(isImageGenerationRequest('Generate a cyberpunk city at night in neon rain'), true);
  assert.equal(isImageGenerationRequest('Portrait of a samurai with glowing katana'), true);
  assert.equal(isImageGenerationRequest('A cute fluffy cat in a meadow'), true);
  assert.equal(isImageGenerationRequest('futuristic sneaker with glowing neon soles and carbon fiber'), true);
  assert.equal(isImageGenerationRequest('cozy coffee shop interior with rain outside window'), true);
});

test('generateImageReasoning answers CFG scale technical question with precision', () => {
  const res = generateImageReasoning('What is CFG scale in diffusion models?');
  assert.ok(res.text.includes('Classifier-Free Guidance'));
  assert.ok(res.text.includes('Recommended Value Ranges'));
  assert.ok(res.text.includes('Flux Schnell'));
  assert.ok(res.thought.includes('CFG'));
});

test('generateImageReasoning answers Euler vs DPM++ question with comparison matrix', () => {
  const res = generateImageReasoning('Compare Euler Ancestral vs DPM++ 2M Karras diffusion samplers');
  assert.ok(res.text.includes('Euler Ancestral'));
  assert.ok(res.text.includes('DPM++ 2M Karras'));
  assert.ok(res.text.includes('Karras noise schedule'));
});

test('generateImageReasoning synthesizes prompt-matched images and metadata for art prompts', () => {
  const res = generateImageReasoning('Cyberpunk city street at night in rain', 'flux-schnell', {
    aspectRatio: '16:9',
    steps: 28,
  });
  assert.ok(res.imageUrls);
  assert.ok(res.imageUrls.length >= 2);
  assert.ok(res.imageUrls[0].includes('pollinations.ai'));
  assert.ok(res.imageMetadata);
  assert.equal(res.imageMetadata.aspectRatio, '16:9');
  assert.equal(res.imageMetadata.steps, 28);
  assert.ok(res.text.includes('Positive Prompt'));
  assert.ok(res.text.includes('Negative Prompt'));
});

// Video Workspace Tests
test('isVideoGenerationRequest differentiates conceptual inquiries from video clips', () => {
  assert.equal(isVideoGenerationRequest('How does frame interpolation work?'), false);
  assert.equal(isVideoGenerationRequest('What is the difference between 24fps and 60fps?'), false);
  assert.equal(isVideoGenerationRequest('What are camera motion prompt tokens?'), false);

  assert.equal(isVideoGenerationRequest('Generate a 5-second video of an astronaut on Mars'), true);
  assert.equal(isVideoGenerationRequest('Drone shot flying over ocean waves crashing on cliffs'), true);
  assert.equal(isVideoGenerationRequest('Futuristic hovercar flying through rainy cyberpunk city'), true);
  assert.equal(isVideoGenerationRequest('hyperlapse of night city traffic with light trails'), true);
});

test('generateVideoReasoning answers frame interpolation technical question', () => {
  const res = generateVideoReasoning('How does AI frame interpolation work?');
  assert.ok(res.text.includes('Optical Flow'));
  assert.ok(res.text.includes('RIFE'));
  assert.ok(res.text.includes('Intermediate Motion Vector'));
});

test('generateVideoReasoning synthesizes multi-shot storyboard and video player specs', () => {
  const res = generateVideoReasoning('Cinematic drone tracking shot flying low over ocean waves', 'cogvideox-5b', {
    duration: 5,
    fps: 24,
  });
  assert.ok(res.videoUrl);
  assert.ok(res.videoMetadata);
  assert.equal(res.videoMetadata.durationSeconds, 5);
  assert.equal(res.videoMetadata.fps, 24);
  assert.ok(res.videoMetadata.scenes && res.videoMetadata.scenes.length === 3);
  assert.ok(res.text.includes('Multi-Shot Cinematic Storyboard'));
  assert.ok(res.text.includes('Camera Movement'));
});


test('extractThinking does not fabricate reasoning when none is provided', () => {
  const result = extractThinking('A normal answer without a think block.', '');
  assert.equal(result.text, 'A normal answer without a think block.');
  assert.equal(result.thought, '');
});
