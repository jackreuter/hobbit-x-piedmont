// Every bot the server can run. Players pick only from BOT_CHOICES (catalog.ts); the others stay here so
// games already started with them carry on, and for the arena and tests.
import { basicPolicy } from './policies/basic';
import { expertPolicy } from './policies/expert';
import { deepPolicyDefault } from './policies/deep';
import { learnedPolicy } from './policies/learned';
import { randomPolicy } from './policies/random';
import { smartPolicy } from './policies/smart';
import type { BotPolicy } from './types';

export const POLICIES: Record<string, BotPolicy> = {
  [expertPolicy.id]: expertPolicy,
  [deepPolicyDefault.id]: deepPolicyDefault,
  [smartPolicy.id]: smartPolicy,
  [basicPolicy.id]: basicPolicy,
  [randomPolicy.id]: randomPolicy,
  [learnedPolicy.id]: learnedPolicy,
};
export { BOT_CHOICES, DEFAULT_POLICY, defaultPolicyFor } from './catalog';
import { DEFAULT_POLICY } from './catalog';
export const getPolicy = (id: string | undefined): BotPolicy => POLICIES[id ?? DEFAULT_POLICY] ?? POLICIES[DEFAULT_POLICY];

export { botToAct, chooseAction, mulberry } from './driver';
export type { BotContext, BotPolicy } from './types';
