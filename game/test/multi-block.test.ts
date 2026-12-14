import {it,expect} from 'vitest';
import '../src/cards';
import {register} from '../src/engine/registry';
import {apply} from '../src/engine/engine';
import {blockOptions,smartPolicy} from '../src/bot/policies/smart';
import {chooseAction,mulberry} from '../src/bot/driver';
import {simulate} from '../src/bot/sim';
import {scenario,act,passUntil} from './helpers';
for(const [key,power,toughness,keywords] of [
 ['guard',1,3,[]],['small',1,1,[]],['bear',2,2,[]],['first',2,2,['first strike']],['menace',2,2,['menace']],['trample',4,4,['trample']],['tough',1,2,[]],
] as const)register({key:`test-multi-${key}`,name:key,cost:'{2}',types:['Creature'],power,toughness,keywords:[...keywords]});
function combat(attackers:string[],blockers:string[]){
 let s=scenario({p0:{battlefield:attackers.map(x=>'test-multi-'+x)},p1:{battlefield:blockers.map(x=>'test-multi-'+x)}});
 s=passUntil(s,x=>x.pending?.kind==='attackers');
 s=act(s,0,{type:'attack',attackers:s.pending?.kind==='attackers'?[...s.pending.options]:[]});
 return passUntil(s,x=>x.pending?.kind==='blockers');
}
it('chooses a double block that kills an attacker a single surviving blocker cannot kill',async()=>{
 const s=combat(['bear'],['guard','small']),attacker=s.combat!.attackers[0];
 const choice=await chooseAction(s,1,smartPolicy,mulberry(1741));
 expect(choice.fallback).toBeUndefined();expect(choice.action.type).toBe('block');
 expect(choice.action.type==='block'&&choice.action.blocks).toHaveLength(2);
 const r=simulate(s,1,choice.action,mulberry(17))!;
 expect(r.state.objects[attacker]?.zone).not.toBe('battlefield');
 expect(r.state.players[1].life).toBe(20);
});
it('includes legal menace coalitions and retains other attackers blocks without reusing a creature',()=>{
 const s=combat(['menace','bear'],['small','small','guard']);
 for(const limit of [6,24]){
  const choices=blockOptions(s,1,limit);expect(choices.length).toBeLessThanOrEqual(limit);
  expect(choices.some(a=>a.type==='block'&&a.blocks.filter(b=>b.attacker===s.combat!.attackers[0]).length===2)).toBe(true);
  for(const a of choices){expect(apply(s,1,a).error).toBeUndefined();if(a.type==='block')expect(new Set(a.blocks.map(b=>b.blocker)).size).toBe(a.blocks.length);}
  expect(new Set(choices.map(a=>JSON.stringify(a))).size).toBe(choices.length);
 }
 expect(blockOptions(s,1,24).some(a=>a.type==='block'&&a.blocks.length===3&&new Set(a.blocks.map(b=>b.attacker)).size===2)).toBe(true);
});
it('does not choose a double block that first strike turns into a losing trade',async()=>{
 const s=combat(['first'],['tough','tough']);
 const choice=await chooseAction(s,1,smartPolicy,mulberry(1741));
 expect(choice.action.type==='block'&&choice.action.blocks.length).toBe(0);
});
it('resolves trample using the combined toughness of multiple blockers',async()=>{
 const s=combat(['trample'],['guard','small']),attacker=s.combat!.attackers[0];
 s.players[1].life=1;
 const chosen=await chooseAction(s,1,smartPolicy,mulberry(1741));
 expect(chosen.action.type==='block'&&chosen.action.blocks.length).toBe(2);
 const ids=s.pending?.kind==='blockers'?s.pending.options:[];
 const end=simulate(s,1,{type:'block',blocks:ids.map(blocker=>({blocker,attacker}))},mulberry(17))!;
 expect(end.state.players[1].life).toBe(1);
});
it('offers three blockers when two cannot deal lethal damage',()=>{
 const s=combat(['trample'],['bear','small','small']);
 expect(blockOptions(s,1,6).some(a=>a.type==='block'&&a.blocks.length===3)).toBe(true);
});
