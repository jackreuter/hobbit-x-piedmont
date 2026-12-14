// The bots players can pick, by id and name only, so the page can list them without loading the bots
// themselves. Every id here must be in POLICIES (index.ts), with the same name. Each cube starts on the
// bot made for it: Deep (policies/deep.ts) beat smart 53% of games in seat-swapped Hobbit matches, and
// Expert (policies/expert.ts) was built on vintage decks. With one choice the lobby shows no bot picker.
import type { CubeId } from '../cubes';

export const BOT_CHOICES: { id: string; label: string }[] = [
  { id: 'deep', label: 'Deep' },
  { id: 'expert', label: 'Expert' },
];
export const DEFAULT_POLICY = 'deep';
export const defaultPolicyFor = (cube: CubeId): string => (cube === 'vintage' ? 'expert' : DEFAULT_POLICY);
