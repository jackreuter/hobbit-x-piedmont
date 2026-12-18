// Vintage cube cards, batch 6: graveyard permissions, squad/replicate/multikicker, stun counters, planeswalkers.
import type { CardDef, Ctx, TriggerDef } from '../../engine/def';
import { addCounters, addMana, dealDamage, destroy, discard, draw, firstObj, gainLife, loseLife, makeTokens, sacrifice, searchLibrary, stackItemFor, surveil, T, tap, untap } from '../../engine/effects';
import { castWithoutPaying, copySpell } from '../../engine/engine';
import { manaValue } from '../../engine/mana';
import { getDef, register, registerSpecial } from '../../engine/registry';
import { randInt, shuffle } from '../../engine/rng';
import { becomeCopy, chars, exists, giveEmblem, log, moveObject, obj, opponent } from '../../engine/state';
import type { ObjId, PlayerId } from '../../engine/types';
import { counterUnlessPays, etb, srcSnap, hasType, isCreatureObj, landEnters, loyalty, mill, TT } from '../lib';
import { vintageCard } from './index';
import { COMPANIONS, ninjutsu } from './keywords';

const PERMANENT = (types: string[]) => types.some((t) => ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Land', 'Planeswalker'].includes(t));
const mvCard = (key: string) => manaValue(getDef(key).cost);
const selfDies = (text: string, resolve: (c: Ctx) => void): TriggerDef => ({
  text, lookBack: true, on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id === self.id, resolve,
});
/** "When this enters, if you cast it" — it came from the stack. */
const enteredFromStack = (text: string, resolve: (c: Ctx) => void, more: Partial<TriggerDef> = {}): TriggerDef => ({
  text, on: (_s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.from === 'stack' && e.newId === self.id, resolve, ...more,
});
/** Times this permanent's spell was kicked (multikicker, squad). */
const kicks = (c: Ctx) => Number(c.s.objects[c.sourceId]?.memory?.kicked ?? 0);
/** A cast trigger's own stack item ("when you cast this spell"). */
const castItem = (c: Ctx) => (c.event?.kind === 'cast' ? c.s.stack.find((it) => it.id === (c.event as { stackId: number }).stackId) : undefined);
/** Squad: create a token copy for each time its squad cost was paid. */
const squad = (): TriggerDef => etb('Squad — When this creature enters, create a token that’s a copy of it for each time its squad cost was paid.', (c) => {
  const n = kicks(c);
  if (n) makeTokens(c.s, c.s.objects[c.sourceId]?.def ?? c.source.def, c.controller, n);
});

export const BATCH6_TOKENS: CardDef[] = [
  { key: 'token-moloid', name: 'Moloid', token: true, colors: ['G'], types: ['Creature'], subtypes: ['Minion'], power: 1, toughness: 1,
    triggers: [{ text: 'Whenever this token attacks, you may mill a card.', optional: 'Mill a card?', on: (_s, e, self) => e.kind === 'attacks' && e.attacker === self.id, resolve: (c) => void mill(c.s, c.controller, 1) }] },
  { key: 'token-beast-44', name: 'Beast', token: true, colors: ['G'], types: ['Creature'], subtypes: ['Beast'], power: 4, toughness: 4 },
  { key: 'token-rogue-22', name: 'Rogue', token: true, colors: ['B'], types: ['Creature'], subtypes: ['Rogue'], power: 2, toughness: 2 },
  { key: 'token-spirit-wst', name: 'Spirit', token: true, colors: [], types: ['Creature'], subtypes: ['Spirit'], power: 1, toughness: 1,
    blockRestriction: (s, _a, blocker) => chars(s, blocker).subtypes.includes('Spirit'), blocksOnly: (s, _b, attacker) => chars(s, attacker).subtypes.includes('Spirit') },
];

export const BATCH6: CardDef[] = [
  vintageCard('iko-226', { // Lurrus of the Dream-Den
    companion: COMPANIONS.lurrus.companion,
    graveyardPermission: { oncePerTurn: true, yourTurnOnly: true, allows: (_s, _self, o) => PERMANENT(getDef(o.def).types) && !getDef(o.def).types.includes('Land') && mvCard(o.def) <= 2 },
  }),
  vintageCard('dmu-32', { // Serra Paragon
    graveyardPermission: { oncePerTurn: true, yourTurnOnly: true, mark: 'paragon', allows: (_s, _self, o) => { const t = getDef(o.def).types; return t.includes('Land') || (PERMANENT(t) && mvCard(o.def) <= 3); } },
  }),
  vintageCard('eoe-192', { // Icetill Explorer
    extraLands: () => 1,
    graveyardPermission: { allows: (_s, _self, o) => getDef(o.def).types.includes('Land') },
    triggers: [{ text: 'Landfall — Whenever a land you control enters, mill a card.', on: (s, e, self) => landEnters(s, e, self) !== null, resolve: (c) => void mill(c.s, c.controller, 1) }],
  }),
  vintageCard('msh-415', { // Mole Man, Moloid Master
    graveyardPermission: { allows: (_s, _self, o) => getDef(o.def).types.includes('Land') },
    triggers: [{ text: 'Landfall — Whenever a land you control enters, create a 1/1 green Minion creature token named Moloid with "Whenever this token attacks, you may mill a card."',
      on: (s, e, self) => landEnters(s, e, self) !== null, resolve: (c) => void makeTokens(c.s, 'token-moloid', c.controller) }],
  }),
  vintageCard('iko-227', { // Lutri, the Spellchaser
    companion: COMPANIONS.lutri.companion,
    triggers: [enteredFromStack('When Lutri enters, if you cast it, copy target instant or sorcery spell you control. You may choose new targets for the copy.', (c) => {
      const id = firstObj(c);
      const it = id !== undefined ? stackItemFor(c.s, id) : undefined;
      if (it) copySpell(c, it.id, c.controller);
    }, { targets: [TT.spell('Target instant or sorcery spell you control', (s, o, p) => o.controller === p && getDef(o.def).types.some((t) => t === 'Instant' || t === 'Sorcery'))] })],
  }),
  vintageCard('pip-23', { // Securitron Squadron
    kicker: { cost: '{3}', multi: true, name: 'Squad' },
    triggers: [
      squad(),
      { text: 'Whenever a creature token you control enters, put a +1/+1 counter on it.',
        on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && !!s.objects[e.newId] && s.objects[e.newId].token && s.objects[e.newId].controller === self.controller && isCreatureObj(s, s.objects[e.newId]),
        resolve: (c) => { const e = c.event; if (e?.kind === 'zoneChange' && e.newId !== null && exists(c.s, e.newId, 'battlefield')) addCounters(c.s, e.newId, '+1/+1', 1); } },
    ],
  }),
  vintageCard('40k-25', { // Sicarian Infiltrator
    kicker: { cost: '{2}', multi: true, name: 'Squad' },
    triggers: [squad(), etb('Benediction of the Omnissiah — When this creature enters, draw a card.', (c) => draw(c.s, c.controller, 1))],
  }),
  vintageCard('mh2-49', { // Lose Focus
    kicker: { cost: '{U}', multi: true, name: 'Replicate' },
    spell: { targets: [TT.spell()], resolve: (c) => counterUnlessPays(c, 2) },
    triggers: [{ text: 'Replicate — When you cast this spell, copy it for each time you paid its replicate cost.', onCast: true, on: () => false,
      resolve: (c) => { const it = castItem(c); for (let i = 0; it && i < Number(it.extra?.kicked ?? 0); i++) copySpell(c, it.id, c.controller); } }],
  }),
  vintageCard('msc-49', { // Batroc the Leaper
    kicker: { cost: '{2}', multi: true, name: 'Multikicker' },
    kickerCounter: '+1/+1',
    triggers: [etb('When Batroc enters, he deals damage equal to his power to each of up to X targets, where X is the number of times he was kicked.', (c) => {
      const o = c.s.objects[c.sourceId];
      if (!o || o.zone !== 'battlefield') return;
      const power = chars(c.s, o).power;
      for (const t of (c.targets[0] ?? []).slice(0, kicks(c))) dealDamage(c.s, srcSnap(c), t, power);
    }, {
      on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId === self.id && !!s.objects[self.id]?.memory?.kicked,
      targetsFor: (e) => {
        const n = e?.kind === 'zoneChange' ? Number(e.obj.memory?.kicked ?? 0) : 0;
        return [{ ...TT.any(`Up to ${n} target${n === 1 ? '' : 's'}`), min: 0, max: n }];
      },
    })],
  }),
  vintageCard('mh3-170', { // Sowing Mycospawn
    kicker: { cost: '{1}{C}' },
    triggers: [
      { text: 'When you cast this spell, search your library for a land card, put it onto the battlefield, then shuffle.', onCast: true, on: () => false,
        resolve: (c) => { const id = searchLibrary(c, c.controller, 'Search for a land card', (o) => hasType(o, 'Land')); if (id !== undefined) moveObject(c.s, id, 'battlefield', { controller: c.controller }); } },
      { text: 'When you cast this spell, if it was kicked, exile target land.', onCast: true, ifKicked: true, on: () => false,
        targets: [T.where('Target land', (s, o) => chars(s, o).types.includes('Land'))],
        resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) moveObject(c.s, id, 'exile'); } },
    ],
  }),
  vintageCard('tdm-1', { // Ugin, Eye of the Storms
    triggers: [
      { text: "When you cast this spell, exile up to one target permanent that's one or more colors.", onCast: true, on: () => false,
        targets: [{ ...T.where('Up to one target colored permanent', (s, o) => chars(s, o).colors.length > 0), min: 0, max: 1 }],
        resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) moveObject(c.s, id, 'exile'); } },
      { text: "Whenever you cast a colorless spell, exile up to one target permanent that's one or more colors.",
        on: (_s, e, self) => e.kind === 'cast' && e.controller === self.controller && e.colors.length === 0,
        targets: [{ ...T.where('Up to one target colored permanent', (s, o) => chars(s, o).colors.length > 0), min: 0, max: 1 }],
        resolve: (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'battlefield')) moveObject(c.s, id, 'exile'); } },
    ],
    activated: [
      loyalty(2, 'You gain 3 life and draw a card.', (c) => { gainLife(c.s, c.controller, 3); draw(c.s, c.controller, 1); }),
      loyalty(0, 'Add {C}{C}{C}.', (c) => addMana(c.s, c.controller, 'C', 3)),
      loyalty(-11, 'Search your library for any number of colorless nonland cards, exile them, then shuffle. Until end of turn, you may cast those cards without paying their mana costs.', (c) => {
        const lib = c.s.players[c.controller].library;
        const options = lib.filter((id) => !hasType(c.s.objects[id], 'Land') && chars(c.s, c.s.objects[id]).colors.length === 0);
        const picks = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Exile any number of colorless nonland cards', options, min: 0, max: options.length, reveal: [...lib] });
        for (const id of picks) { const n = moveObject(c.s, id, 'exile'); if (n !== null) c.s.mayPlay.push({ id: n, player: c.controller, untilTurn: c.s.turn, free: true }); }
        shuffle(c.s, lib);
      }),
    ],
  }),
  vintageCard('mb2-79', { // Comet, Stellar Pup
    activated: [loyalty(0, 'Roll a six-sided die and do what it says (squirrels, regrowth, damage, or +1).', (c) => {
      const o = c.s.objects[c.sourceId];
      const roll = randInt(c.s, 6) + 1;
      log(c.s, `${c.s.players[c.controller].name} rolls ${roll}`);
      const shift = (n: number) => { if (o?.zone === 'battlefield') o.counters.loyalty = Math.max(0, (o.counters.loyalty ?? 0) + n); };
      if (roll <= 2) {
        shift(2);
        const ids = makeTokens(c.s, 'token-squirrel', c.controller, 2);
        c.s.effects.push({ id: c.s.nextId++, kind: 'keywords', objs: ids, keywords: ['haste'], until: 'eot', timestamp: c.s.timestamp++ });
      } else if (roll === 3) {
        shift(-1);
        const options = c.s.players[c.controller].graveyard.filter((id) => mvCard(c.s.objects[id].def) <= 2);
        const [pick] = options.length ? c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Return a card with mana value 2 or less to your hand', options, min: 1, max: 1 }) : [];
        if (pick !== undefined) moveObject(c.s, pick, 'hand');
      } else if (roll <= 5) {
        const n = o?.zone === 'battlefield' ? o.counters.loyalty ?? 0 : 0;
        const p = opponent(c.controller);
        const options: ObjId[] = c.s.battlefield.filter((id) => isCreatureObj(c.s, c.s.objects[id]));
        const choice = c.ask<number>(c.controller, { kind: 'option', prompt: `Comet deals ${n} damage to`, options: [c.s.players[p].name, c.s.players[c.controller].name, ...options.map((id) => getDef(c.s.objects[id].def).name)] });
        const target = choice === 0 ? { kind: 'player' as const, id: p } : choice === 1 ? { kind: 'player' as const, id: c.controller } : { kind: 'object' as const, id: options[choice - 2] };
        if (n && (target.kind === 'player' || exists(c.s, target.id, 'battlefield'))) dealDamage(c.s, srcSnap(c), target, n);
        shift(-2);
      } else { shift(1); c.s.turnFlags[`extraLoyalty:${c.sourceId}`] = 2; log(c.s, 'Comet may activate his loyalty ability two more times this turn'); }
    })],
  }),
  vintageCard('war-220', { // Tamiyo, Collector of Tales
    shieldsDiscardSacrifice: true,
    activated: [
      loyalty(1, 'Choose a nonland card name, then reveal the top four cards of your library. Put all cards with the chosen name from among them into your hand and the rest into your graveyard.', (c) => {
        const lib = c.s.players[c.controller].library;
        const names = [...new Set(lib.filter((id) => !hasType(c.s.objects[id], 'Land')).map((id) => getDef(c.s.objects[id].def).name))].sort();
        const options = [...names, 'Something else'];
        const name = options[c.ask<number>(c.controller, { kind: 'option', prompt: 'Choose a nonland card name', options })] ?? '';
        for (const id of lib.slice(0, 4)) moveObject(c.s, id, getDef(c.s.objects[id].def).name === name ? 'hand' : 'graveyard');
      }),
      loyalty(-3, 'Return target card from your graveyard to your hand.', (c) => { const id = firstObj(c); if (id !== undefined && exists(c.s, id, 'graveyard')) moveObject(c.s, id, 'hand'); },
        { targets: [TT.cardInGraveyard('Target card in your graveyard', (_s, o, p) => o.owner === p)] }),
    ],
  }),
  vintageCard('war-234', { // Saheeli, Sublime Artificer
    activated: [loyalty(-2, "Target artifact you control becomes a copy of another target artifact or creature you control until end of turn, except it's an artifact in addition to its other types.", (c) => {
      const a = firstObj(c, 0), b = firstObj(c, 1);
      if (a === undefined || b === undefined || a === b || !exists(c.s, a, 'battlefield') || !exists(c.s, b, 'battlefield')) return;
      becomeCopy(c.s, a, c.s.objects[b].def, { addTypes: ['Artifact'] });
      const o = c.s.objects[a];
      o.memory = { ...(o.memory ?? {}), copyUntilEot: c.s.turn };
    }, { targets: [
      T.where('Target artifact you control', (s, o, p) => o.controller === p && chars(s, o).types.includes('Artifact')),
      T.where('Another target artifact or creature you control', (s, o, p) => o.controller === p && chars(s, o).types.some((t) => t === 'Artifact' || t === 'Creature')),
    ] })],
    triggers: [{ text: 'Whenever you cast a noncreature spell, create a 1/1 colorless Servo artifact creature token.',
      on: (_s, e, self) => e.kind === 'cast' && e.controller === self.controller && !e.types.includes('Creature'), resolve: (c) => void makeTokens(c.s, 'token-servo', c.controller) }],
  }),
  vintageCard('tle-182', { // Wan Shi Tong, All-Knowing
    triggers: [
      etb("When Wan Shi Tong enters, target nonland permanent's owner puts it into their library second from the top or on the bottom.", (c) => {
        const id = firstObj(c);
        if (id === undefined || !exists(c.s, id, 'battlefield')) return;
        const owner = obj(c.s, id).owner;
        const bottom = c.ask<number>(owner, { kind: 'option', prompt: 'Put it second from the top or on the bottom?', options: ['Second from the top', 'Bottom'] }) === 1;
        const n = moveObject(c.s, id, 'library', bottom ? {} : { position: 'top' });
        const lib = c.s.players[owner].library;
        if (n !== null && bottom) { lib.splice(lib.indexOf(n), 1); lib.push(n); }
        else if (n !== null && lib.length > 1 && lib[0] === n) { lib.splice(0, 1); lib.splice(1, 0, n); }
      }, { targets: [T.where('Target nonland permanent', (s, o) => !chars(s, o).types.includes('Land'))] }),
      { text: 'Whenever one or more cards are put into a library from anywhere, create two 1/1 colorless Spirit creature tokens.', oneOrMore: true,
        on: (_s, e) => e.kind === 'zoneChange' && e.to === 'library' && e.from !== null,
        resolve: (c) => void makeTokens(c.s, 'token-spirit-wst', c.controller, 2) },
    ],
  }),
  vintageCard('msh-89', { // Black Widow, Super Spy
    triggers: [{ text: 'Whenever Black Widow deals combat damage to a player, that player exiles cards from the top of their library until they exile a nonland card. You may put a +1/+1 counter on Black Widow. If you don\'t, you may cast the exiled nonland card until end of turn and mana of any type can be spent to cast that spell.',
      on: (_s, e, self) => e.kind === 'damage' && e.combat && e.source.id === self.id && e.target.kind === 'player',
      resolve: (c) => {
        const e = c.event;
        if (e?.kind !== 'damage' || e.target.kind !== 'player') return;
        const lib = c.s.players[e.target.id].library;
        let hit: ObjId | null = null;
        while (lib.length && hit === null) { const id = lib[0]; const land = hasType(c.s.objects[id], 'Land'); const n = moveObject(c.s, id, 'exile'); if (!land) hit = n; }
        if (exists(c.s, c.sourceId, 'battlefield') && c.ask<boolean>(c.controller, { kind: 'yesno', prompt: 'Put a +1/+1 counter on Black Widow? (Otherwise you may cast the exiled card this turn.)' })) { addCounters(c.s, c.sourceId, '+1/+1', 1); return; }
        if (hit !== null) c.s.mayPlay.push({ id: hit, player: c.controller, untilTurn: c.s.turn, anyType: true });
      } }],
  }),
  vintageCard('ncc-81', { // Currency Converter
    triggers: [{ text: 'Whenever you discard a card, you may exile that card from your graveyard.', optional: 'Exile the discarded card with Currency Converter?',
      on: (_s, e, self) => e.kind === 'discard' && e.player === self.controller,
      resolve: (c) => {
        const e = c.event;
        if (e?.kind !== 'discard' || e.newId == null || !exists(c.s, e.newId, 'graveyard')) return;
        const n = moveObject(c.s, e.newId, 'exile');
        const src = c.s.objects[c.sourceId];
        if (n !== null && src?.zone === 'battlefield') src.memory = { ...(src.memory ?? {}), converted: `${src.memory?.converted ?? ''}${n},` };
      } }],
    activated: [
      { text: '{2}, {T}: Draw a card, then discard a card.', cost: { mana: '{2}', tap: true }, resolve: (c) => {
        draw(c.s, c.controller, 1);
        const hand = c.s.players[c.controller].hand;
        if (!hand.length) return;
        const [d] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Discard a card', options: [...hand], min: 1, max: 1 });
        if (d !== undefined) discard(c.s, d);
      } },
      { text: "{T}: Put a card exiled with this artifact into its owner's graveyard. If it's a land card, create a Treasure token. If it's a nonland card, create a 2/2 black Rogue creature token.", cost: { tap: true },
        condition: (s, self) => String(self.memory?.converted ?? '').split(',').filter(Boolean).some((id) => exists(s, Number(id), 'exile')),
        resolve: (c) => {
          const src = c.s.objects[c.sourceId];
          const ids = String(src?.memory?.converted ?? '').split(',').filter(Boolean).map(Number).filter((id) => exists(c.s, id, 'exile'));
          if (!ids.length) return;
          const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Choose a card exiled with Currency Converter', options: ids, min: 1, max: 1 });
          if (pick === undefined) return;
          const land = hasType(c.s.objects[pick], 'Land');
          moveObject(c.s, pick, 'graveyard');
          makeTokens(c.s, land ? 'token-treasure' : 'token-rogue-22', c.controller);
        } },
    ],
  }),
  vintageCard('lrw-272', { // Shelldock Isle
    entersTapped: true,
    triggers: [etb('Hideaway 4 (When this land enters, look at the top four cards of your library, exile one face down, then put the rest on the bottom in a random order.)', (c) => {
      const lib = c.s.players[c.controller].library;
      const top = lib.slice(0, 4);
      if (!top.length) return;
      const [pick] = c.ask<ObjId[]>(c.controller, { kind: 'objects', prompt: 'Exile one face down', options: top, min: 1, max: 1, reveal: top });
      const rest = top.filter((id) => id !== pick);
      for (const id of rest) lib.splice(lib.indexOf(id), 1);
      shuffle(c.s, rest); lib.push(...rest);
      if (pick === undefined) return;
      const n = moveObject(c.s, pick, 'exile');
      // Face down: only its owner may look at it (the opponent's view hides it, see redact).
      if (n !== null) c.s.objects[n].memory = { ...(c.s.objects[n].memory ?? {}), hiddenExile: 1 };
      const src = c.s.objects[c.sourceId];
      if (n !== null && src?.zone === 'battlefield') src.memory = { ...(src.memory ?? {}), hidden: n };
    })],
    activated: [{ text: '{U}, {T}: You may play the exiled card without paying its mana cost if a library has twenty or fewer cards in it.', cost: { mana: '{U}', tap: true },
      condition: (s, self) => self.memory?.hidden !== undefined && s.players.some((p) => p.library.length <= 20),
      resolve: (c) => {
        const id = Number(c.s.objects[c.sourceId]?.memory?.hidden);
        if (!exists(c.s, id, 'exile')) return;
        // A spell is cast right now, as the ability resolves, whatever its type (a sorcery too, on any turn).
        if (!hasType(obj(c.s, id), 'Land')) {
          const name = getDef(obj(c.s, id).def).name;
          if (c.ask<boolean>(c.controller, { kind: 'yesno', prompt: `Cast ${name} without paying its mana cost?` })) castWithoutPaying(c, id);
          return;
        }
        // A land is played later this turn, the normal way (a land drop, in a main phase).
        c.s.mayPlay.push({ id, player: c.controller, untilTurn: c.s.turn, free: true });
        // It's about to be played: turned face up (under the land, lit up as playable) so both players see it.
        const m = { ...(c.s.objects[id].memory ?? {}) };
        delete m.hiddenExile;
        c.s.objects[id].memory = m;
      } }],
  }),
  vintageCard('dsk-6', { // Enduring Innocence
    triggers: [
      { text: 'Whenever one or more other creatures you control with power 2 or less enter, draw a card. This ability triggers only once each turn.', oneOrMore: true, oncePerTurn: true,
        on: (s, e, self) => e.kind === 'zoneChange' && e.to === 'battlefield' && e.newId !== null && e.newId !== self.id && !!s.objects[e.newId]
          && s.objects[e.newId].controller === self.controller && isCreatureObj(s, s.objects[e.newId]) && chars(s, s.objects[e.newId]).power <= 2,
        resolve: (c) => draw(c.s, c.controller, 1) },
      { text: "When Enduring Innocence dies, if it was a creature, return it to the battlefield under its owner's control. It's an enchantment. (It's not a creature.)", lookBack: true,
        on: (_s, e, self) => e.kind === 'zoneChange' && e.from === 'battlefield' && e.to === 'graveyard' && e.obj.id === self.id && e.obj.types.includes('Creature'),
        resolve: (c) => {
          const e = c.event;
          if (e?.kind !== 'zoneChange' || e.newId === null || !exists(c.s, e.newId, 'graveyard')) return;
          moveObject(c.s, e.newId, 'battlefield', { controller: c.source.owner, memory: { notCreature: 1 } });
        } },
    ],
  }),
  vintageCard('eoc-13', { // Baloth Prime
    entersTapped: true,
    entersWithCounters: { stun: 6 },
    triggers: [{ text: 'Whenever you sacrifice a land, create a tapped 4/4 green Beast creature token and untap this creature.',
      on: (_s, e, self) => e.kind === 'sacrifice' && e.controller === self.controller && e.obj.types.includes('Land'),
      resolve: (c) => { makeTokens(c.s, 'token-beast-44', c.controller, 1, { tapped: true }); untap(c.s, c.sourceId); } }],
    activated: [{ text: '{4}, Sacrifice a land: You gain 2 life.', cost: { mana: '{4}', sacrifice: { count: 1, prompt: 'Sacrifice a land', filter: (s, o) => chars(s, o).types.includes('Land') } },
      resolve: (c) => gainLife(c.s, c.controller, 2) }],
  }),
  vintageCard('dsk-220', { // Kaito, Bane of Nightmares
    statics: [
      { text: "During your turn, as long as Kaito has one or more loyalty counters on him, he's a 3/4 Ninja creature and has hexproof.", layer: 4,
        affects: (s, self, o) => self.id === o.id && s.active === self.controller && (self.counters.loyalty ?? 0) > 0,
        apply: (c) => { if (!c.types.includes('Creature')) c.types.push('Creature'); if (!c.subtypes.includes('Ninja')) c.subtypes.push('Ninja'); } },
      { text: '(3/4 with hexproof)', layer: '7a', affects: (s, self, o) => self.id === o.id && s.active === self.controller && (self.counters.loyalty ?? 0) > 0,
        apply: (c) => { c.power = 3; c.toughness = 4; c.keywords.add('hexproof'); } },
    ],
    activated: [
      ninjutsu('{1}{U}{B}'),
      loyalty(1, 'You get an emblem with "Ninjas you control get +1/+1."', (c) => giveEmblem(c.s, c.controller, 'emblem-kaito')),
      loyalty(0, 'Surveil 2. Then draw a card for each opponent who lost life this turn.', (c) => {
        surveil(c, 2);
        if (c.s.turnLog.some((e) => e.kind === 'lifeLoss' && e.player !== c.controller) || c.s.turnLog.some((e) => e.kind === 'damage' && e.target.kind === 'player' && e.target.id !== c.controller && e.amount > 0)) draw(c.s, c.controller, 1);
      }),
      loyalty(-2, 'Tap target creature. Put two stun counters on it.', (c) => { const id = firstObj(c); if (id === undefined || !exists(c.s, id, 'battlefield')) return; tap(c.s, id); addCounters(c.s, id, 'stun', 2); },
        { targets: [T.creature()] }),
    ],
  }),
];

register(...BATCH6_TOKENS, ...BATCH6);
void destroy; void loseLife; void sacrifice; void (0 as unknown as PlayerId);

// Serra Paragon's rider on the permanent it let you play (memory.paragon; queued by emit()).
registerSpecial('paragonRider', {
  text: () => 'When this permanent is put into a graveyard from the battlefield, exile it and you gain 2 life.',
  resolve: (c, data) => { const id = data.id as ObjId; if (exists(c.s, id, 'graveyard')) moveObject(c.s, id, 'exile'); gainLife(c.s, c.controller, 2); },
});
