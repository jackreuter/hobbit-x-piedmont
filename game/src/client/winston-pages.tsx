// A seat at a Winston draft (src/winston.ts): the face-down deck, three piles, and your turn's choice.
// The draft table page (draft-pages.tsx) supplies the header pieces and your arranged picks below.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { DraftTableMsg } from '../draft';
import type { WinstonEvent, WinstonView } from '../winston';
import { getDef } from '../engine/registry';
import { CardImg, CardPreview, SiteNav } from './card-views';
import { Hovered, useHover } from './hover';
import type { DraftConnection } from './site-api';
import './winston.css';

const pileName = (i: number) => `pile ${i + 1}`;
function listPiles(ps: number[]): string {
  const names = ps.map((p) => String(p + 1));
  return names.length === 1 ? `pile ${names[0]}` : `piles ${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}
function describe(e: WinstonEvent, names: string[]): string {
  const who = names[e.seat];
  const passed = e.passed.length ? `passed ${listPiles(e.passed)}, then ` : '';
  return e.took === 'deck'
    ? `${who} passed all three piles and drew from the deck.`
    : `${who} ${passed}took ${pileName(e.took.pile)} (${e.took.count} card${e.took.count === 1 ? '' : 's'}).`;
}

/** A stack of face-down cards; a few backs show how tall it is. */
function Stack({ n, max = 7 }: { n: number; max?: number }) {
  const shown = Math.min(n, max);
  return (
    <div class="w-stack" style={{ '--n': shown }}>
      {Array.from({ length: shown }, (_, i) => <span key={i} class="w-back" style={{ '--i': i }} />)}
      {n === 0 && <span class="w-empty">empty</span>}
    </div>
  );
}

/** How long a card drawn blind from the deck shows face up on the deck before it joins your picks. */
const DRAW_SHOW_MS = 900;

export function WinstonBoard({ conn, t, w, picks }: {
  conn: DraftConnection; t: DraftTableMsg; w: WinstonView;
  /** Your arranged picks, given the cards to show (a card being drawn joins them after its reveal). */
  picks: (shown: string[]) => ComponentChildren;
}) {
  const hover = useHover();
  const [revealedAt, setRevealedAt] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const mine = !w.done && w.turn === t.you;
  // A new look (another pile, or a new turn) starts face down.
  const lookKey = `${w.turn}:${w.at}:${w.piles.join(',')}:${w.log.length}:${w.deck}`;
  // (Revealed means "this look was turned over": a new look is face down in the very same render.)
  const revealed = revealedAt === lookKey;
  const setRevealed = (on: boolean) => setRevealedAt(on ? lookKey : null);
  useEffect(() => { setSent(false); }, [lookKey]);
  useEffect(() => { if (conn.error) setSent(false); }, [conn.error]);
  // A card you drew blind from the deck turns over on top of it for a moment.
  const [drawn, setDrawn] = useState<string | null>(null);
  const seenPicks = useRef(w.picks.length);
  useEffect(() => {
    const before = seenPicks.current;
    seenPicks.current = w.picks.length;
    const e = w.log.find((x) => x.seat === t.you); // your latest turn (a bot may have moved since)
    if (w.picks.length !== before + 1 || !e || e.took !== 'deck') return;
    setDrawn(w.picks[w.picks.length - 1]);
    const timer = setTimeout(() => setDrawn(null), DRAW_SHOW_MS);
    return () => clearTimeout(timer);
  }, [w.picks.length]);
  const names = t.joined.map((x) => x ?? '');
  const last = w.piles.reduce((at, n, i) => (n > 0 ? i : at), -1);
  const move = (m: 'take' | 'pass') => { if (sent) return; setSent(true); conn.send({ t: 'winston', move: m }); };

  return (
    <div class="draft-table">
      <header class="draft-head">
        <SiteNav here="drafts" />
        <div class="draft-status">
          <h1>{t.name}</h1>
          {w.done ? <b>Draft complete</b> : mine ? <b class="w-yours">Your turn</b> : <span>{names[w.turn]}'s turn{w.seats[w.turn].bot ? ' (bot)' : ''}</span>}
          <span class="muted">Winston · {w.poolSize}-card pool · {w.deck} left in the deck</span>
          {conn.status !== 'open' && <span class="warn">Reconnecting…</span>}
          {conn.error && <span class="warn">{conn.error}</span>}
        </div>
        <ol class="seat-ring">
          {names.map((name, i) => (
            <li key={i} class={`${i === t.you ? 'you' : ''} ${w.seats[i].bot ? 'bot' : ''} ${!w.done && i === w.turn ? 'turn' : ''}`} title={`${w.seats[i].picks} cards`}>
              <span class={`dot ${t.online[i] ? 'on' : ''}`} />{name} <span class="muted">· {w.seats[i].picks}</span>
            </li>
          ))}
        </ol>
      </header>

      <div class="draft-body">
        <section class="draft-pack felt">
          {w.done ? (
            <div class="draft-done">
              <h2>Every card is drafted. You have {w.picks.length}.</h2>
              {t.decks?.[t.you] ? <p><a class="button-link primary big" href={`#build=${t.decks[t.you]}`}>Build your deck</a> <a class="button-link" href={`#deck=${t.decks[t.you]}`}>See your pool</a></p> : <p class="muted">Saving decks…</p>}
              {t.decks && <p class="small">Everyone's pools: {t.decks.map((d, i) => d && <a key={i} class="comma" href={`#deck=${d}`}>{names[i]}</a>)}</p>}
              <p class="small muted">Saved decks show up in the lobby's deck pickers, so you can play each other there.</p>
            </div>
          ) : (
            <>
              <div class="w-table">
                <div class="w-deck">
                  <div class="w-deck-top">
                    <Stack n={w.deck} max={9} />
                    {drawn && <div class="w-drawn" key={drawn}><CardImg k={drawn} onHover={hover.set} /></div>}
                  </div>
                  <span class="w-label">Deck <b>{w.deck}</b></span>
                </div>
                {w.piles.map((n, i) => {
                  const now = i === w.at;
                  const cls = `w-pile ${now ? 'at' : ''} ${now && mine ? 'mine' : ''} ${now && mine && !revealed ? 'pulse' : ''} ${now && mine && revealed ? 'open' : ''}`;
                  return (
                    <button key={i} type="button" class={cls} disabled={!(now && mine) || revealed} onClick={() => setRevealed(true)}
                      title={now && mine ? 'Look at this pile' : undefined}>
                      <Stack n={n} />
                      <span class="w-label">Pile {i + 1} <b>{n}</b></span>
                    </button>
                  );
                })}
              </div>

              <div class="w-choice">
                {mine && revealed && w.looking && (
                  <>
                    <div class="w-reveal">
                      {w.looking.map((k, i) => <CardImg key={`${k}:${i}`} k={k} onHover={hover.set} />)}
                    </div>
                    <div class="w-buttons">
                      <button class="primary big" disabled={sent} onClick={() => move('take')}>Take {w.looking.length === 1 ? 'it' : `all ${w.looking.length}`}</button>
                      {w.canPass
                        ? <button class="big" disabled={sent} onClick={() => move('pass')}>{w.at < last ? `Pass: add a card, look at pile ${w.piles.findIndex((n, i) => i > w.at && n > 0) + 1}` : 'Pass: draw the top card of the deck'}</button>
                        : <span class="small">The deck is empty, so this pile is yours.</span>}
                    </div>
                  </>
                )}
                {!mine && <p class="w-hint muted">{names[w.turn]} is looking at pile {w.at + 1}.</p>}
              </div>
            </>
          )}
          {w.log.length > 0 && (
            <ul class="w-log small">
              {w.log.map((e, i) => <li key={w.log.length - i}>{describe(e, names)}</li>)}
            </ul>
          )}
        </section>

        <aside class="draft-side paper">
          <Hovered hover={hover}>{(k) => <CardPreview k={k} />}</Hovered>
          {w.seen.some((s) => s.length) && (
            <div class="side-block">
              <h3>Cards you've seen</h3>
              {w.seen.map((s, i) => s.length > 0 && (
                <p key={i} class="small"><b>Pile {i + 1}:</b> {s.map((k, j) => <span key={j} class="comma w-seen-card" onPointerEnter={() => hover.set(k)}>{getDef(k).name}</span>)}</p>
              ))}
              <p class="small muted">Cards added after you looked stay hidden.</p>
            </div>
          )}
        </aside>
      </div>

      {picks(drawn ? w.picks.slice(0, -1) : w.picks)}
    </div>
  );
}
