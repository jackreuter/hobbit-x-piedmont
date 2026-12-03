// Every bot the game knows. Add a new policy here and it appears in the lobby and the arena.
import { basicPolicy } from './policies/basic';
import { randomPolicy } from './policies/random';
import type { BotPolicy } from './types';

export const POLICIES: Record<string, BotPolicy> = {
  [basicPolicy.id]: basicPolicy,
  [randomPolicy.id]: randomPolicy,
};
export const DEFAULT_POLICY = basicPolicy.id;
export const getPolicy = (id: string | undefined): BotPolicy => POLICIES[id ?? DEFAULT_POLICY] ?? POLICIES[DEFAULT_POLICY];

export { botToAct, chooseAction, mulberry } from './driver';
export type { BotContext, BotPolicy } from './types';
