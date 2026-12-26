export function getAskConversationKey(matchId: string, matchResetKey: number): string {
  return `${matchId}:${matchResetKey}`;
}

export function shouldClearAskHistory(previousKey: string, nextKey: string): boolean {
  return previousKey !== nextKey;
}
