let activeTeam: string | undefined;

export function setActiveTeam(team?: string) {
  activeTeam = team;
}

export const activeTeamId = () => activeTeam;
