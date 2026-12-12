// Claude prices in US dollars per million tokens (Anthropic API, Dec 2026). Used to show what each AI step costs.
// No SDK import here, so the options page and popup stay light.
export const MODELS = {
  'claude-opus-5-5': { label: 'Opus 5.5', in: 4, out: 20 },
  'claude-sonnet-5-5': { label: 'Sonnet 5.5', in: 2, out: 10 },
  'claude-haiku-5-5': { label: 'Haiku 5.5', in: 0.10, out: 0.50 },
};

export const label = (model) => MODELS[model]?.label || model;

export function cost(model, inputTokens, outputTokens) {
  const p = MODELS[model];
  if (!p) return null;
  return (inputTokens * p.in + outputTokens * p.out) / 1e6;
}

export function money(usd) {
  if (usd == null) return '?';
  if (usd < 0.01) return '$' + usd.toFixed(4).replace(/0+$/, '');
  return '$' + usd.toFixed(2);
}
