// Dev-only test page for the phone layout: mounts the real play client on a made-up mid-game board, or a real
// game with ?real=<deck>,<deck>. Use the browser's phone size to see the portrait layout.
import './audit.js'; // window.audit(): lists buttons/cards that are off-screen or covered (layout testing)
// Open http://localhost:5181/play/mockup-portrait.html on the dev server.
import '/src/client/main.tsx';
import { scenario } from '/test/helpers';
import { BASICS } from '/src/cards';
import { DECKS, withBasics } from '/src/decks';
import { LocalController } from '/src/client/controller';
import { Session } from '/src/engine/session';
import type { GameState, PlayerId } from '/src/engine/types';

const s: GameState = scenario({
  active: 0,
  p0: {
    battlefield: [
      'hob-165', 'hob-154', 'hob-14', 'hob-102', 'hob-17', 'c21-249', // Thorin, Dwalin, Fíli, Stalwart, Kíli, Warhammer
      BASICS.R, BASICS.R, BASICS.R, BASICS.W, BASICS.W, 'hob-185', 'hob-187', 'msc-240', 'spm-179', // lands (Evolving Wilds: a library search; Daily Bugle: three abilities)
    ],
    hand: ['cn2-157', 'hob-111', 'hob-21', 'msc-575', 'hob-95'], // Flame Slash, Smaug's Fury, Moment of Glory, Pacifism, Mauler
    graveyard: ['dsk-110', 'hob-95'],
  },
  p1: {
    battlefield: [
      'hob-150', 'hob-61', 'hob-80', 'hob-140', 'hob-148', // Chief Warg, Azog, Ravening Warg, Wargling, Bolg
      BASICS.B, BASICS.B, BASICS.B, BASICS.G, BASICS.G, 'hob-188', // lands
    ],
    hand: ['clb-119', 'dsk-110', BASICS.B, BASICS.G],
    graveyard: ['clb-119', 'hob-140', 'hob-80', 'dsk-110', 'hob-183', 'hob-61'],
  },
});

const objs = Object.values(s.objects);
const find = (p: PlayerId, def: string, n = 0) => objs.filter((o) => o.controller === p && o.def === def && o.zone === 'battlefield')[n];
s.players[0].name = 'Jack';
s.players[1].name = 'Dani';
s.players[0].life = 17;
s.players[1].life = 14;
s.turn = 9;
find(0, 'c21-249').attachedTo = find(0, 'hob-165').id; // Warhammer on Thorin
find(0, 'hob-17').controlSince = s.turn; // Kíli came in this turn
for (const [p, def, n] of [[0, BASICS.R, 0], [0, BASICS.R, 1], [0, 'hob-187', 0], [1, 'hob-148', 0], [1, BASICS.B, 0], [1, BASICS.G, 0], [1, BASICS.G, 1], [1, 'hob-188', 0]] as const) {
  find(p as PlayerId, def, n).tapped = true;
}

// A few log lines, so the side panel's log isn't empty.
s.log = [
  'T8 Dani: Dani casts Bolg of the North.',
  'T8 Dani: Bolg of the North attacks. Jack loses 4 life.',
  'T9 Jack: Jack plays Iron Hills.',
  'T9 Jack: Jack equips Loxodon Warhammer to Thorin Oakenshield.',
  'T9 Jack: Jack casts Kíli the Resourceful.',
];
s.logAt = [];
try { localStorage.setItem('hobbit-panel', 'closed'); } catch { /* storage unavailable */ }

// ?real=<deck id>,<deck id>[&seed=N]: a real game from the opening hands instead (hot-seat, both players on the phone).
const q = new URLSearchParams(location.search);
const real = q.get('real')?.split(',');
const ctl = q.has('resume') ? LocalController.resume()! : real
  ? new LocalController(Session.start({ decks: [withBasics(DECKS[real[0]].cards), withBasics(DECKS[real[1]].cards)], names: ['Jack', 'Dani'], seed: Number(q.get('seed') ?? 7), first: 0 }))
  : new LocalController(new Session({ opts: { decks: [[], []], seed: 1, first: 0, skipMulligan: true } as never, actions: [] }, s));
(window as unknown as { ctl: unknown }).ctl = ctl;
const mount = () => {
  const m = (window as unknown as { __mountGame?: (c: unknown) => void }).__mountGame;
  if (!m) { requestAnimationFrame(mount); return; }
  m(ctl);
};
mount();

// Testing aid: window.bot(steps, until?) plays random legal moves for whoever is to act (the fuzz-test bot),
// stopping early when until(state) is true. Lets a test jump to a busier board before playing by hand.
import { randomCandidates } from '/src/engine/legal';
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
(window as unknown as { bot: unknown }).bot = (steps: number, until?: (s: GameState) => boolean, passBias = 0.3) => {
  for (let i = 0; i < steps; i++) {
    const st = ctl.state;
    if (until?.(st)) return `stopped after ${i}`;
    const c = randomCandidates(st, rnd);
    if (!c) return 'no moves';
    if (st.pending?.kind === 'priority' && rnd() < passBias) { ctl.act(c.player, { type: 'pass' }); continue; }
    const acts = c.actions.filter((a) => !(a.type === 'activate' && 'color' in a)); // don't tap lands for nothing
    const tries = st.pending?.kind === 'attackers' ? acts : [...acts].sort(() => rnd() - 0.5);
    if (!tries.some((a) => !ctl.act(c.player, a)) && st.pending?.kind === 'priority') ctl.act(c.player, { type: 'pass' });
  }
  return 'done';
};
(window as unknown as { cands: unknown }).cands = () => randomCandidates(ctl.state, rnd);
