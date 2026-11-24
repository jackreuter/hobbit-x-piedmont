// Plays one bot-vs-bot game with the cards implemented so far and prints the log.
// Run: npm run demo [seed]
import { BASICS } from './cards';
import { newGame } from './engine/engine';
import { randomStep } from './engine/legal';

const seed = Number(process.argv[2] ?? 42);
const tim = ['iko-8', 'hob-100', 'eoe-156', 'hob-20', '2xm-237', 'fdn-252', 'hob-1', 'woe-249', 'hob-173', 'c21-245', 'msc-774', 'rtr-99', 'hob-11', 'spm-65'];
const eric = ['hob-62', 'hob-126', 'tdm-85', 'hob-85', 'fdn-181', 'spm-137', 'spm-62', 'iko-77', 'spm-65'];
const deck = (cards: string[], lands: string[]) => [
  ...Array.from({ length: 24 }, (_, i) => cards[i % cards.length]),
  ...Array.from({ length: 16 }, (_, i) => lands[i % lands.length]),
];

let r = seed;
const rnd = () => {
  r = (r * 1103515245 + 12345) % 2147483648;
  return r / 2147483648;
};

let s = newGame({ decks: [deck(tim, [BASICS.W, BASICS.R]), deck(eric, [BASICS.B, BASICS.B, BASICS.U, BASICS.G])], names: ['Tim', 'Eric'], seed });
let actions = 0;
const t0 = performance.now();
while (!s.over && actions < 5000) {
  s = randomStep(s, rnd, 0.25);
  actions++;
}
const ms = performance.now() - t0;
console.log(s.log.join('\n'));
console.log(`\n${s.over ? `Winner: ${s.winner === null ? 'draw' : s.players[s.winner].name}` : 'No winner yet'} after ${s.turn} turns, ${actions} actions (${(ms / actions).toFixed(1)} ms/action incl. bot retries)`);
console.log(`Life: Tim ${s.players[0].life}, Eric ${s.players[1].life}`);
