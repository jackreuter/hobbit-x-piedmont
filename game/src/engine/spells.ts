// The ordered rules text on a spell: main text first, then each spliced card (CR 702.47).
import { getDef } from './registry';
import type { StackItem } from './types';

export function spellParts(item: StackItem) {
  const d = getDef(item.def);
  const main = item.extra?.adventure ? d.adventure?.spell : d.spell;
  return [main?.modes ? main.modes[item.mode ?? 0] : main,
    ...(item.splices ?? []).map((part) => {
      const sp = getDef(part.def).spell;
      return sp?.modes ? sp.modes[part.mode ?? 0] : sp;
    })];
}

export function spellTargets(item: StackItem) {
  return spellParts(item).flatMap((part) => part?.targets ?? []);
}
