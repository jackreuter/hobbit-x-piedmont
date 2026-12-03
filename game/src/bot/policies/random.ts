// Any legal move, chosen at random (passes about a third of the time). The baseline to beat.
import type { BotPolicy } from '../types';

export const randomPolicy: BotPolicy = {
  id: 'random',
  label: 'Random',
  decide({ candidates, rnd, view }) {
    const c = candidates();
    if (view.pending?.kind === 'priority' && rnd() < 0.35) return { type: 'pass' };
    return c[Math.floor(rnd() * c.length)];
  },
};
