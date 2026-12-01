export const session = (id = 'session-a', used = 32000) => ({
  id, title: '設計メモの確認', backend: {backend:'codex',model:'test-model',source:'session'}, platform: 'web', lifecycle: 'open',
  updatedAt: '2026-11-08T01:00:00.000Z',
  modelExecution: {configuredModel: 'test-model', effectiveModel: 'observed-model'},
  contextUsage: {usedTokens: used, contextWindow: 128000, source: 'codex-app-server', updatedAt: '2026-11-08T01:00:00.000Z'},
  tokenUsage: {inputTokens: 50000, cachedInputTokens: 30000, outputTokens: 2500, updatedAt: '2026-11-08T01:00:00.000Z'},
  cwd: '/private/path', contextKey: 'private-chat', messages: ['PRIVATE PROMPT'],
});
export const page = (sessions, more = false, cursor = null) => ({sessions, meta: {hasMore: more, nextCursor: cursor}});
export const waitFor = async fn => {
  const until = Date.now() + 6000;
  while (!fn()) {if (Date.now() > until) throw new Error('condition timed out'); await new Promise(resolve => setTimeout(resolve, 10));}
};
