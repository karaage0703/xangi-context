const number = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const text = (value, max = 160) => typeof value === 'string' ? value.slice(0, max) : '';
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;

/** Keep an explicit allowlist: never persist raw API payloads, prompts or paths. */
export function normalizeSession(raw) {
  if (!raw || typeof raw.id !== 'string' || !/^[a-zA-Z0-9._:-]{1,200}$/.test(raw.id)) return null;
  const context = raw.contextUsage;
  const usedTokens = number(context?.usedTokens);
  const contextWindow = number(context?.contextWindow);
  const measured = usedTokens !== null && contextWindow !== null && contextWindow > 0;
  return {
    id: raw.id,
    title: text(raw.title) || '名称なしのセッション',
    backend: text(typeof raw.backend==='object'?raw.backend?.backend:raw.backend, 80) || '不明',
    model: text(raw.modelExecution?.effectiveModel ?? raw.modelExecution?.configuredModel ?? raw.backend?.model, 100),
    platform: text(raw.platform, 30) || '不明',
    lifecycle: raw.lifecycle === 'closed' ? 'closed' : 'open',
    updatedAt: date(raw.updatedAt),
    usedTokens: measured ? usedTokens : null,
    contextWindow: measured ? contextWindow : null,
    contextUpdatedAt: measured ? date(context.updatedAt) : null,
    source: measured ? text(context.source, 80) || '不明' : null,
    inputTokens: number(raw.tokenUsage?.inputTokens),
    cachedInputTokens: number(raw.tokenUsage?.cachedInputTokens),
    outputTokens: number(raw.tokenUsage?.outputTokens),
    tokenUpdatedAt: date(raw.tokenUsage?.updatedAt),
  };
}

export function measurementKey(session) {
  return JSON.stringify(['usedTokens', 'contextWindow', 'contextUpdatedAt', 'source', 'inputTokens', 'cachedInputTokens', 'outputTokens', 'tokenUpdatedAt'].map(key => session[key]));
}

export function usagePercent(session) {
  return session.usedTokens === null || !session.contextWindow ? null : session.usedTokens / session.contextWindow * 100;
}
