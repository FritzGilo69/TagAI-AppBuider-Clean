export type AgentSpecialistRole = 'architect' | 'implementation' | 'security';

export interface AgentSpecialistReview {
  role: AgentSpecialistRole;
  findings: string;
  error?: string;
}

const SPECIALIST_INSTRUCTIONS: Record<AgentSpecialistRole, string> = {
  architect: 'Act as the architecture specialist. Identify the smallest coherent implementation plan, relevant modules and integration risks.',
  implementation: 'Act as the implementation and test specialist. Identify likely code paths, edge cases, regression tests and measurable acceptance criteria.',
  security: 'Act as the security specialist. Identify trust boundaries, unsafe assumptions, data exposure risks and fail-closed requirements.',
};

/**
 * Run independent, read-only specialist reviews concurrently. These agents
 * provide advice only; the primary agent remains the sole tool executor.
 */
export async function runParallelSpecialistReviews(
  mission: string,
  inventory: string,
  ask: (role: AgentSpecialistRole, prompt: string) => Promise<string>,
): Promise<AgentSpecialistReview[]> {
  const roles: AgentSpecialistRole[] = ['architect', 'implementation', 'security'];
  const settled = await Promise.allSettled(roles.map(async (role) => {
    const prompt = [
      'You are an independent TagAI specialist sub-agent. This is a read-only review; do not claim to inspect files or execute tools.',
      SPECIALIST_INSTRUCTIONS[role],
      'Return concise prioritized findings, concrete verification ideas, and any blockers. Maximum 1,800 characters.',
      'MISSION:',
      mission.slice(0, 2500),
      'PROJECT INVENTORY:',
      inventory.slice(0, 5000),
    ].join('\n\n');
    const findings = String(await ask(role, prompt)).trim().slice(0, 1800);
    if (!findings) throw new Error('The specialist returned an empty review.');
    return { role, findings } satisfies AgentSpecialistReview;
  }));
  return settled.map((result, index) => result.status === 'fulfilled'
    ? result.value
    : { role: roles[index], findings: '', error: result.reason?.message || 'Specialist review failed.' });
}
