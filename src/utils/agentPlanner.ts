export interface AgentPlanStep {
  title: string;
  description: string;
  verification: string;
}

export type ParsedAgentPlan =
  | { kind: 'clarification'; summary: string; questions: string[] }
  | { kind: 'plan'; summary: string; steps: AgentPlanStep[] };

/** Parse and bound the structured plan returned by a small local model. */
export function parseAgentPlanResponse(rawResponse: string): ParsedAgentPlan {
  const raw = String(rawResponse || '').trim();
  if (!raw) throw new Error('The model returned an empty planning response.');
  if (raw.length > 16_000) throw new Error('The model planning response exceeded the 16 KB safety limit.');

  const jsonText = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  let parsed: any;
  try { parsed = JSON.parse(jsonText); }
  catch { throw new Error('The model did not return valid plan JSON. No plan steps were accepted.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('The model plan must be a JSON object.');
  }

  const summary = typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 1000) : '';
  const questions = Array.isArray(parsed.clarifyingQuestions)
    ? parsed.clarifyingQuestions
      .filter((item: unknown): item is string => typeof item === 'string')
      .map((item: string) => item.trim().slice(0, 300))
      .filter(Boolean)
      .slice(0, 6)
    : [];

  if (parsed.needsClarification === true || questions.length > 0) {
    return {
      kind: 'clarification',
      summary: summary || 'I need clarification before preparing a safe plan.',
      questions: questions.length ? questions : ['Please clarify the missing requirements before planning.'],
    };
  }

  const sourceSteps = Array.isArray(parsed.steps) ? parsed.steps.slice(0, 8) : [];
  const seenTitles = new Set<string>();
  const steps = sourceSteps.flatMap((step: any): AgentPlanStep[] => {
    if (!step || typeof step.title !== 'string' || !step.title.trim()) return [];
    const title = step.title.trim().slice(0, 180);
    const key = title.toLowerCase();
    if (seenTitles.has(key)) return [];
    seenTitles.add(key);
    const description = typeof step.description === 'string' ? step.description.trim().slice(0, 1200) : '';
    const verification = typeof step.verification === 'string' ? step.verification.trim().slice(0, 600) : '';
    if (!verification) return [];
    return [{ title, description, verification }];
  });

  if (!steps.length) {
    throw new Error('The model returned no usable plan steps with verification instructions. No work was executed.');
  }
  return { kind: 'plan', summary, steps };
}
