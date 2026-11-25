// Plays one bot-vs-bot game with the cards implemented so far and prints the log.
// Run: npm run demo [seed]
import './cards';
import { DECKS, withBasics } from './decks';
import { newGame } from './engine/engine';
import { randomStep } from './engine/legal';

const seed = Number(process.argv[2] ?? 42);
let r = seed;
const rnd = () => {
  r = (r * 1103515245 + 12345) % 2147483648;
  return r / 2147483648;
};

let s = newGame({ decks: [withBasics(DECKS['d1-tim'].cards), withBasics(DECKS['kmvujchlc'].cards)], names: ['Tim', 'Eric'], seed });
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
