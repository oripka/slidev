/** Keep nearby slides first, followed by recently rendered slides. */
export function selectPreviewCache(nearby: number[], recent: number[], limit: number): number[] {
  return [...new Set([...nearby, ...recent])].slice(0, Math.max(0, limit))
}
