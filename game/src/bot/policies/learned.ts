// The lookahead bot scoring positions with the learned model (src/bot/learn) instead of hand-set weights.
// It uses the model shipped with the app (src/bot/learn/model.json). Training runs can point it at a
// candidate instead: setModel() (the improve loop does this through the LEARNED_MODEL env variable).
import shipped from '../learn/model.json';
import { ValueModel, type ModelFile } from '../learn/model';
import type { BotPolicy } from '../types';
import { searchPolicy } from './smart';

let model: ValueModel | null = null;
/** Use this model for the learned bot from now on (tests and training runs). */
export function setModel(m: ValueModel): void { model = m; }
function current(): ValueModel {
  return (model ??= ValueModel.fromFile(shipped as ModelFile));
}

export const learnedPolicy: BotPolicy = searchPolicy('learned', 'Learned (experimental)', (s, me) => current().score(s, me), 0.05);
