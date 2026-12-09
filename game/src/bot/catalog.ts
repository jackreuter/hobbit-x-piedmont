// The bots players can pick, by id and name only, so the page can list them without loading the bots
// themselves. Just the strongest: the deep bot (src/bot/policies/deep.ts), which beat smart 53% of
// games in seat-swapped matches. With one choice the lobby shows no bot picker. Every id here must be in
// POLICIES (index.ts), with the same name.
export const BOT_CHOICES: { id: string; label: string }[] = [
  { id: 'deep', label: 'Deep' },
];
export const DEFAULT_POLICY = 'deep';
