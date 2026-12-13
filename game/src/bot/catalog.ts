// The bots players can pick, by id and name only, so the page can list them without loading the bots
// themselves (the learned bot's model is a couple of megabytes). Keep in sync with POLICIES in index.ts.
export const BOT_CHOICES: { id: string; label: string }[] = [
  { id: 'expert', label: 'Expert' },
  { id: 'smart', label: 'Smart' },
  { id: 'learned', label: 'Learned (experimental)' },
  { id: 'basic', label: 'Basic' },
  { id: 'random', label: 'Random' },
];
export const DEFAULT_POLICY = 'expert';
