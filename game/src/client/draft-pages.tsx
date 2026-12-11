// Booster drafts and Winston tables: #booster lists tables and makes new ones; #draft=<id>&s=<seat token> is a seat.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { DraftFormat, DraftLobbyEntry } from '../draft';
import { WINSTON_DEFAULT_POOL, WINSTON_MAX_SEATS, WINSTON_MIN_POOL, WINSTON_MIN_SEATS } from '../winston';
import { CUBES, cubeOf } from '../cubes';
import { CubeSelect, useCubeChoice } from './cube-choice';
import { WinstonBoard } from './winston-pages';
import { MAX_SEATS, MIN_SEATS } from '../draft';
import { getDef } from '../engine/registry';
import { CardImg, CardPreview, ColorPips, poolColors, SiteNav } from './card-views';
import { ArrangedColumns, ColumnCount } from './arrange';
import { arrange, MAX_COLUMNS, MIN_COLUMNS, withColumnCount, withCompanion, type PileLayout } from '../pile-layout';
import { companionProblem } from '../preparation';
import { CompanionBox } from './companion-box';
import {
  cancelDraftTable, createDraftTable, DraftConnection, draftSeatLink, joinDraftTable, listDrafts, rememberDraftSeat, savedDraftSeats,
} from './site-api';
import './site.css';

const TIMERS = [0, 30, 45, 60, 90, 120];
const ME_KEY = 'hobbit-me';
const me = () => { try { return localStorage.getItem(ME_KEY) ?? ''; } catch { return ''; } };
const setMe = (n: string) => { try { localStorage.setItem(ME_KEY, n); } catch { /* private */ } };
/** Which lobby a table belongs to (tables made before Winston are booster drafts). */
const formatOf = (d: DraftLobbyEntry): DraftFormat => d.format ?? 'booster';
const go = (id: string, token: string) => { rememberDraftSeat(id, token); location.hash = `draft=${id}&s=${token}`; };
const STATUS = { open: 'Waiting to start', drafting: 'Drafting', done: 'Finished' } as const;

export function DraftsPage({ format = 'booster' }: { format?: DraftFormat }) {
  const winston = format === 'winston';
  const [drafts, setDrafts] = useState<DraftLobbyEntry[] | null>(null);
  const [name, setName] = useState(me);
  const [title, setTitle] = useState('');
  const [seats, setSeats] = useState(winston ? 2 : 8);
  const [poolSize, setPoolSize] = useState(WINSTON_DEFAULT_POOL);
  const [lo, hi] = winston ? [WINSTON_MIN_SEATS, WINSTON_MAX_SEATS] : [MIN_SEATS, MAX_SEATS];
  const seatChoices = Array.from({ length: hi - lo + 1 }, (_, i) => i + lo);
  const [cube, setCube] = useCubeChoice();
  const cubeSize = CUBES[cube].keys.length;
  const [timer, setTimer] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const mine = savedDraftSeats();

  useEffect(() => {
    let live = true;
    const load = () => listDrafts().then((d) => live && setDrafts(d.filter((x) => formatOf(x) === format))).catch(() => live && setDrafts((x) => x ?? []));
    load();
    const t = setInterval(load, 4000);
    return () => { live = false; clearInterval(t); };
  }, []);

  const run = async (f: () => Promise<void>) => {
    setBusy(true); setErr(null);
    try { await f(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const create = () => run(async () => {
    if (!name.trim()) throw new Error('Enter your name first.');
    setMe(name.trim());
    if (winston && !(poolSize >= WINSTON_MIN_POOL && poolSize <= cubeSize)) throw new Error(`The pool has ${WINSTON_MIN_POOL}–${cubeSize} cards.`);
    const { id, seat } = await createDraftTable({ name: title.trim(), host: name.trim(), cube, seats, timer: winston ? 0 : timer, ...(winston ? { format, poolSize } : {}) });
    go(id, seat);
  });
  const join = (d: DraftLobbyEntry) => run(async () => {
    if (!name.trim()) throw new Error('Enter your name first.');
    setMe(name.trim());
    const { seat } = await joinDraftTable(d.id, name.trim());
    go(d.id, seat);
  });
  const rejoinAs = (d: DraftLobbyEntry, seat: number) => run(async () => {
    const { seat: token } = await draftSeatLink(d.id, seat);
    go(d.id, token);
  });

  const live = (drafts ?? []).filter((d) => d.status !== 'done');
  const done = (drafts ?? []).filter((d) => d.status === 'done');

  return (
    <div class="site-page">
      <SiteNav here="drafts" />
      <h1>{winston ? 'Winston draft' : 'Booster draft'}</h1>
      <p class="muted"><a href="#draft">Other formats</a> · {winston
        ? 'Take turns looking at three face-down piles: take one, or pass it (it grows by a card) and look at the next. Pass all three and you draw blind from the deck.'
        : 'Three packs of fifteen.'} Friends sit down from this page before the host starts; bots take the empty seats. When it ends, everyone's picks are saved as decks to build.</p>

      <section class="panel">
        <h2>New table</h2>
        <div class="form-grid">
          <label>Your name<input type="text" maxLength={24} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} placeholder="Who are you?" /></label>
          <label>Table name<input type="text" maxLength={60} value={title} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} placeholder={`Draft ${new Date().toISOString().slice(0, 10)}`} /></label>
          <label>Cube<CubeSelect value={cube} onChange={setCube} /></label>
          <label>Seats<select value={seats} onChange={(e) => setSeats(Number((e.target as HTMLSelectElement).value))}>
            {seatChoices.map((n) => <option key={n} value={n}>{n} seats</option>)}
          </select></label>
          {winston
            ? <label>Pool size<input type="number" min={WINSTON_MIN_POOL} max={cubeSize} step={1} value={poolSize} onInput={(e) => setPoolSize(Number((e.target as HTMLInputElement).value))} /></label>
            : <label>Pick timer<select value={timer} onChange={(e) => setTimer(Number((e.target as HTMLSelectElement).value))}>
              {TIMERS.map((t) => <option key={t} value={t}>{t ? `${t} seconds` : 'No timer'}</option>)}
            </select></label>}
          <button class="primary" disabled={busy} onClick={create}>{busy ? 'Creating…' : 'Create table'}</button>
        </div>
        {timer > 0 && <p class="small muted">When time runs out, you get the card a bot would take.</p>}
      </section>
      {err && <p class="warn">{err}</p>}

      <section class="panel">
        <h2>Tables</h2>
        {drafts === null && <p class="muted">Loading…</p>}
        {drafts && live.length === 0 && <p class="muted">No tables right now. Create one above.</p>}
        {live.map((d) => (
          <div class="table-row" key={d.id}>
            <div>
              <b>{d.name}</b> <span class="muted small">· {CUBES[cubeOf(d.cube)].name} · {STATUS[d.status]}{d.poolSize ? ` · ${d.poolSize}-card pool` : ''}{d.status === 'drafting' && d.round !== undefined ? `, pack ${d.round + 1}` : ''} · {d.humans.length} of {d.seats} seats taken{d.timer ? ` · ${d.timer}s picks` : ''}</span>
              <div class="small">{d.humans.join(', ')}</div>
            </div>
            <span class="row-acts">
              {mine[d.id] && <button class="tiny primary" onClick={() => go(d.id, mine[d.id])}>Back to your seat</button>}
              {!mine[d.id] && d.status === 'open' && d.humans.length < d.seats && <button class="tiny primary" disabled={busy} onClick={() => join(d)}>Sit down</button>}
              {!mine[d.id] && d.humans.map((h, i) => <button key={i} class="tiny" disabled={busy} onClick={() => rejoinAs(d, i)}>Rejoin as {h}</button>)}
              {d.status === 'open' && <button class="tiny" disabled={busy} onClick={() => confirm(`Cancel “${d.name}”?`) && run(async () => { await cancelDraftTable(d.id); setDrafts((x) => x?.filter((y) => y.id !== d.id) ?? null); })}>Cancel</button>}
            </span>
          </div>
        ))}
      </section>

      {done.length > 0 && (
        <section class="panel">
          <h2>Finished drafts</h2>
          {done.map((d) => (
            <div class="table-row" key={d.id}>
              <div><b>{d.name}</b> <span class="muted small">· {CUBES[cubeOf(d.cube)].name} · {new Date(d.created).toLocaleDateString()} · {d.humans.join(', ')}</span></div>
              <span class="row-acts">
                {mine[d.id] && <button class="tiny" onClick={() => go(d.id, mine[d.id])}>Your picks</button>}
                <a class="button-link tiny" href="#decks">Decks</a>
              </span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function useConnection(id: string, token: string): DraftConnection {
  const conn = useMemo(() => new DraftConnection(id, token), [id, token]);
  const [, tick] = useState(0);
  useEffect(() => {
    const off = conn.subscribe(() => tick((t) => t + 1));
    tick((t) => t + 1); // the first message may have arrived before we started listening
    return () => { off(); conn.close(); };
  }, [conn]);
  return conn;
}

function Countdown({ deadline }: { deadline: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t); }, []);
  const left = Math.max(0, Math.ceil((deadline - now) / 1000));
  return <span class={`countdown ${left <= 10 ? 'low' : ''}`}>{left}s</span>;
}

export function DraftTable({ id, token }: { id: string; token: string }) {
  const conn = useConnection(id, token);
  const [hover, setHover] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  // Your arrangement of your picks: kept on the server (so the deck you build gets it) and on this device.
  const [layout, setLayoutState] = useState<PileLayout | null>(null);
  const layoutKey = `draft-layout:${id}:${token}`;
  const sendTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    try { const x = JSON.parse(localStorage.getItem(layoutKey) ?? 'null'); if (x?.cols) setLayoutState(x); } catch { /* none */ }
  }, [layoutKey]);
  const serverLayout = conn.table?.layout ?? null;
  useEffect(() => { if (serverLayout && !layout) setLayoutState(serverLayout); }, [serverLayout]);
  const setLayout = (l: PileLayout) => {
    setLayoutState(l);
    try { localStorage.setItem(layoutKey, JSON.stringify(l)); } catch { /* private mode */ }
    clearTimeout(sendTimer.current);
    sendTimer.current = setTimeout(() => conn.send({ t: 'layout', layout: l }), 300) as unknown as number;
  };
  const t = conn.table;
  const v = t?.view ?? null;
  const w = t?.winston ?? null;
  const packKey = v?.pack ? `${v.pack.id}:${v.pack.cards.length}` : '';
  useEffect(() => { setChosen(null); setSent(null); }, [packKey]);
  useEffect(() => { if (conn.error) setSent(null); }, [conn.error]);

  if (!t) {
    return <div class="site-page"><SiteNav here="drafts" /><p class="muted">{conn.error ?? (conn.status === 'closed' ? 'Connection lost, retrying…' : 'Joining the table…')}</p><a href="#draft">All tables</a></div>;
  }

  const pick = (k: string) => { if (sent) return; setSent(k); conn.send({ t: 'pick', card: k }); };
  /** Your picks in columns, with the companion slot beside them. */
  const picksArea = (l: PileLayout) => (
    <div class="picks-with-companion">
      <ArrangedColumns layout={l} onChange={setLayout} onHover={setHover} withSide />
      <CompanionBox k={l.companion ?? null} problem={l.companion ? companionProblem(l.companion, l.cols.flat()) : null} onHover={setHover}
        onSet={(k) => setLayout(withCompanion(l, k))} onClear={() => setLayout(withCompanion(l, null))} />
    </div>
  );
  const mainCount = (l: PileLayout) => l.cols.reduce((n, c) => n + c.length, 0);
  const copyInvite = async () => { try { await navigator.clipboard.writeText(`${location.origin}${location.pathname}#booster`); } catch { /* ignore */ } };

  // Before the start: who's here, and the host's Start button.
  if (!v && !w) {
    const bots = t.joined.filter((x) => !x).length;
    return (
      <div class="site-page">
        <SiteNav here="drafts" />
        <h1>{t.name}</h1>
        <p class="muted">{CUBES[cubeOf(t.cube)].name} · {t.format === 'winston' ? 'Winston draft · ' : ''}{t.seats} seats{t.format === 'winston' ? '' : t.timer ? ` · ${t.timer} seconds a pick` : ' · no pick timer'}. Friends join from the <a href={t.format === 'winston' ? '#winston' : '#booster'}>Draft → {t.format === 'winston' ? 'Winston' : 'Booster draft'}</a> page.</p>
        <ol class="seat-list">
          {t.joined.map((n, i) => (
            <li key={i}>{n ? <><span class={`dot ${t.online[i] ? 'on' : ''}`} /> <b>{n}</b>{i === 0 && ' (host)'}{i === t.you && ' — you'}</> : <span class="muted">open (a bot, if nobody sits down)</span>}</li>
          ))}
        </ol>
        {t.you === 0
          ? <button class="primary big" disabled={conn.status !== 'open'} onClick={() => conn.send({ t: 'start' })}>Start the draft{bots ? ` with ${bots} bot${bots > 1 ? 's' : ''}` : ''}</button>
          : <p class="muted">Waiting for {t.joined[0]} to start the draft.</p>}
        <p><button class="tiny" onClick={copyInvite}>Copy the Draft page link</button></p>
        {conn.error && <p class="warn">{conn.error}</p>}
      </div>
    );
  }

  if (w) {
    return (
      <WinstonBoard conn={conn} t={t} w={w} picks={(shown) => { const arrangedW = arrange(layout, shown); return (
        <section class="draft-picks felt">
          <div class="pack-head">
            <h2>Your picks <span class="muted">({mainCount(arrangedW)}{arrangedW.side.length ? ` + ${arrangedW.side.length} sideboard` : ''}{arrangedW.companion ? ' + companion' : ''})</span></h2>
            <span class="small muted">Drag cards to arrange them, or double-click one to send it to (or back from) the sideboard. The deck you build starts this way.</span>
            <ColumnCount n={arrangedW.cols.length} min={MIN_COLUMNS} max={MAX_COLUMNS} onChange={(n) => setLayout(withColumnCount(arrangedW, n))} />
          </div>
          {picksArea(arrangedW)}
        </section>
      ); }} />
    );
  }
  if (!v) return null;
  const n = t.seats;
  const from = (t.you - v.direction + n) % n;
  const to = (t.you + v.direction + n) % n;
  const pickNo = v.pack ? v.packSize - v.pack.cards.length + 1 : null;
  const myDeck = t.decks?.[t.you] ?? null;
  const arranged = arrange(layout, v.picks);

  return (
    <div class="draft-table">
      <header class="draft-head">
        <SiteNav here="drafts" />
        <div class="draft-status">
          <h1>{t.name}</h1>
          {v.done ? <b>Draft complete</b> : <span>Pack <b>{v.round + 1}</b> of {v.rounds}{pickNo ? <> · pick <b>{pickNo}</b> of {v.packSize}</> : ''} · passing {v.direction === 1 ? 'left →' : '← right'} to {t.joined[to]}</span>}
          {t.deadline && v.pack && !v.done && <Countdown deadline={t.deadline} />}
          {conn.status !== 'open' && <span class="warn">Reconnecting…</span>}
          {conn.error && <span class="warn">{conn.error}</span>}
        </div>
        <ol class="seat-ring">
          {t.joined.map((name, i) => {
            const s = v.seats[i];
            return (
              <li key={i} class={`${i === t.you ? 'you' : ''} ${s.bot ? 'bot' : ''}`} title={`${s.picks} picks${s.waiting ? `, ${s.waiting} pack${s.waiting > 1 ? 's' : ''} waiting` : ''}`}>
                <span class={`dot ${t.online[i] ? 'on' : ''}`} />{name}
                {!v.done && <span class="packs">{'▮'.repeat(Math.min(s.waiting, 4))}</span>}
              </li>
            );
          })}
        </ol>
      </header>

      <div class="draft-body">
        <section class="draft-pack felt">
          {v.done ? (
            <div class="draft-done">
              <h2>All {v.picks.length} picks are in.</h2>
              {myDeck ? <p><a class="button-link primary big" href={`#build=${myDeck}`}>Build your deck</a> <a class="button-link" href={`#deck=${myDeck}`}>See your pool</a></p> : <p class="muted">Saving decks…</p>}
              {t.decks && <p class="small">Everyone's decks: {t.decks.map((d, i) => d && <a key={i} class="comma" href={`#deck=${d}`}>{t.joined[i]}</a>)}</p>}
            </div>
          ) : v.pack ? (
            <>
              <div class="pack-head">
                <h2>Your pack <span class="muted">({v.pack.cards.length} cards)</span></h2>
                <span class="small muted">Click a card to choose it, then Pick (or double-click).</span>
                <button class="primary" disabled={!chosen || !!sent} onClick={() => chosen && pick(chosen)}>{sent ? 'Picking…' : chosen ? `Pick ${getDef(chosen).name}` : 'Pick'}</button>
              </div>
              <div class="pack-grid">
                {v.pack.cards.map((k) => (
                  <CardImg key={k} k={k} onHover={setHover} class={`${chosen === k ? 'chosen' : ''} ${sent === k ? 'sent' : ''}`}
                    onClick={(e) => { if (e.detail >= 2) pick(k); else setChosen(k); }} />
                ))}
              </div>
            </>
          ) : (
            <div class="draft-wait">
              <h2>Waiting for a pack</h2>
              <p class="muted">{t.joined[from]} passes to you next{v.seats[from].waiting ? ` (they have ${v.seats[from].waiting} to pick from)` : ''}.</p>
            </div>
          )}
        </section>

        <aside class="draft-side paper">
          <CardPreview k={hover} />
          <div class="side-block">
            <h3>Your colors so far</h3>
            <ColorPips colors={poolColors(v.picks).slice(0, 3)} />
          </div>
        </aside>
      </div>

      <section class="draft-picks felt">
        <div class="pack-head">
          <h2>Your picks <span class="muted">({mainCount(arranged)}{arranged.side.length ? ` + ${arranged.side.length} sideboard` : ''}{arranged.companion ? ' + companion' : ''})</span></h2>
          <span class="small muted">Drag cards to arrange them, or double-click one to send it to (or back from) the sideboard. The deck you build starts this way.</span>
          <ColumnCount n={arranged.cols.length} min={MIN_COLUMNS} max={MAX_COLUMNS} onChange={(n) => setLayout(withColumnCount(arranged, n))} />
        </div>
        {picksArea(arranged)}
      </section>
    </div>
  );
}
