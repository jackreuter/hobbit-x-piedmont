// Choosing a cube (drafts, the deck builder). The last choice on this device is the next page's default.
import { useState } from 'preact/hooks';
import { CUBE_IDS, CUBES, cubeOf, type CubeId } from '../cubes';

const KEY = 'cube-choice';
const lastCube = (): CubeId => { try { return cubeOf(localStorage.getItem(KEY)); } catch { return 'vintage'; } };

export function useCubeChoice(): [CubeId, (c: CubeId) => void] {
  const [cube, set] = useState(lastCube);
  return [cube, (c) => { set(c); try { localStorage.setItem(KEY, c); } catch { /* private mode */ } }];
}

export function CubeSelect({ value, onChange }: { value: CubeId; onChange: (c: CubeId) => void }) {
  return (
    <select aria-label="Cube" value={value} onChange={(e) => onChange(cubeOf((e.target as HTMLSelectElement).value))}>
      {CUBE_IDS.map((c) => <option key={c} value={c}>{CUBES[c].name}</option>)}
    </select>
  );
}

/** The same choice as two buttons, where it's the page's first question. */
export function CubePicker({ value, onChange }: { value: CubeId; onChange: (c: CubeId) => void }) {
  return (
    <div class="cube-picker" role="group" aria-label="Cube">
      {CUBE_IDS.map((c) => (
        <button key={c} class={c === value ? 'primary' : ''} aria-pressed={c === value} onClick={() => onChange(c)}>{CUBES[c].name}</button>
      ))}
    </div>
  );
}
