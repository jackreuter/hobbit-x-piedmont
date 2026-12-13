// Every bot the game knows. Add a new policy here and it appears in the lobby and the arena.
import { basicPolicy } from './policies/basic';
import { expertPolicy } from './policies/expert';
import { learnedPolicy } from './policies/learned';
import { randomPolicy } from './policies/random';
import { smartPolicy } from './policies/smart';
import type { BotPolicy } from './types';

export const POLICIES: Record<string, BotPolicy> = {
  [expertPolicy.id]: expertPolicy,
  [smartPolicy.id]: smartPolicy,
  [basicPolicy.id]: basicPolicy,
  [randomPolicy.id]: randomPolicy,
  [learnedPolicy.id]: learnedPolicy,
};
export { BOT_CHOICES, DEFAULT_POLICY } from './catalog';
import { DEFAULT_POLICY } from './catalog';
export const getPolicy = (id: string | undefined): BotPolicy => POLICIES[id ?? DEFAULT_POLICY] ?? POLICIES[DEFAULT_POLICY];

export { botToAct, chooseAction, mulberry } from './driver';
export type { BotContext, BotPolicy } from './types';
