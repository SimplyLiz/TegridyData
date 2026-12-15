/**
 * Reciprocal Rank Fusion: Jede Rangfolge (beste zuerst) gibt einer ID 1 / (k + Rang).
 * Gleichstand löst die ID aufsteigend auf.
 */
export function fuse(rankings: string[][], k = 60): string[] {
  const ranksOf = new Map<string, number[]>()
  for (const ranking of rankings) {
    for (const [i, id] of [...new Set(ranking)].entries()) {
      const ranks = ranksOf.get(id)
      if (ranks) ranks.push(i + 1)
      else ranksOf.set(id, [i + 1])
    }
  }
  // Sortiert summieren, sonst macht die Rundung aus Rang 1+2 und 2+1 verschiedene Werte.
  const scored = [...ranksOf].map(([id, ranks]) => ({
    id,
    score: ranks.sort((a, b) => a - b).reduce((sum, rank) => sum + 1 / (k + rank), 0),
  }))
  return scored
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((s) => s.id)
}
