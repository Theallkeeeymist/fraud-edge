export function contributionOf(b) {
  return (b?.score ?? 0) * (b?.fusion_weight ?? 0)
}

export function rankBranches(branches = []) {
  return [...branches]
    .map((b) => ({ ...b, contribution: contributionOf(b) }))
    .sort((x, y) => Math.abs(y.contribution) - Math.abs(x.contribution))
}

export function dominantBranch(branches = []) {
  return rankBranches(branches)[0] ?? null
}

export const BRANCH_INFO = {
  V: { description: 'V branch contribution' },
  D: { description: 'D branch contribution' },
  MC: { description: 'MC branch contribution' },
  ID: { description: 'ID branch contribution' },
  Velocity: { description: 'Velocity branch contribution' },
  Other: { description: 'Other branch contribution' },
  V_raw: { description: 'V_raw branch contribution' },
}
