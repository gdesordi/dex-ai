export interface SkillsDestination {
  rootDirectory: '.agents' | '.kiro';
  skillsDirectory: 'skills';
  agentsDirectory: 'agents';
  agentFileExtension: '.json' | '.md';
  relativePath: '.agents/skills' | '.kiro/skills';
}

export function resolveSkillsDestination(
  appName: string,
  uriScheme: string,
): SkillsDestination {
  const environment = `${appName} ${uriScheme}`.toLowerCase();
  if (environment.includes('kiro')) {
    return {
      rootDirectory: '.kiro',
      skillsDirectory: 'skills',
      agentsDirectory: 'agents',
      agentFileExtension: '.json',
      relativePath: '.kiro/skills',
    };
  }
  return {
    rootDirectory: '.agents',
    skillsDirectory: 'skills',
    agentsDirectory: 'agents',
    agentFileExtension: '.md',
    relativePath: '.agents/skills',
  };
}

export function globalRootDirectory(target: SkillsDestination, kind: 'skills' | 'agents'): string {
  return kind === 'agents' && target.rootDirectory === '.agents' ? '.copilot' : target.rootDirectory;
}


export type ArtifactKind = 'skills' | 'agents' | 'instructions' | 'mcp';

export function artifactDestination(target: SkillsDestination, kind: ArtifactKind, global: boolean): string | undefined {
  if (kind === 'skills' || kind === 'agents') return `${global ? globalRootDirectory(target, kind) : target.rootDirectory}/${kind}`;
  if (target.rootDirectory !== '.kiro') return undefined;
  return kind === 'instructions' ? '.kiro/steering' : '.kiro/settings/mcp.json';
}
