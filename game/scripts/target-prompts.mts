// Lists every target prompt in the card pool, with the card's rules text, for auditing.
import '../src/cards';
import { allDefs } from '../src/engine/registry';
import type { TargetSpec } from '../src/engine/def';

const rows: string[] = [];
const add = (key: string, name: string, where: string, specs: TargetSpec[] | undefined) => {
  (specs ?? []).forEach((sp, i) => rows.push([key, name, where, i, sp.prompt, sp.min ?? 1, sp.max ?? 1, sp.zone ?? ''].join('\t')));
};
for (const d of allDefs()) {
  const sp = d.spell as any;
  if (sp?.targetsFor) { add(d.key, d.name, 'spell', sp.targetsFor({})); if (d.kicker) add(d.key, d.name, 'spell kicked', sp.targetsFor({ kicked: 1 })); }
  else add(d.key, d.name, 'spell', sp?.targets);
  sp?.modes?.forEach((m: any, i: number) => add(d.key, d.name, `mode ${i}`, m.targets));
  const a = d.adventure as any;
  if (a) { add(d.key, d.name, 'adventure', a.spell.targets); a.spell.modes?.forEach((m: any, i: number) => add(d.key, d.name, `adv mode ${i}`, m.targets)); }
  (d.activated ?? []).forEach((ab: any, i: number) => add(d.key, d.name, `ability ${i}`, ab.targets));
  (d.triggers ?? []).forEach((t: any, i: number) => { add(d.key, d.name, `trigger ${i}`, t.targets); t.modes?.forEach((m: any, j: number) => add(d.key, d.name, `trigger ${i} mode ${j}`, m.targets)); });
}
console.log(rows.join('\n'));
