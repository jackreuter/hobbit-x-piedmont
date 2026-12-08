"""Snapshot the vintage cube from CubeCobra and list the cards the engine needs data for.

Run from game/:
    python3 scripts/vintage_cube.py
    python3 scripts/card_data.py --ids scripts/vintage-ids.txt --out src/cards/data-vintage.json

Writes:
- src/cubes/vintage.json: every card in the cube (name + engine key), in CubeCobra's order.
  A card the engine already knows by name (from the Hobbit cube) keeps its existing key, so its
  behaviour is shared; other cards are keyed by the printing CubeCobra lists ("{set}-{number}").
- scripts/vintage-ids.txt: the keys that need Scryfall data in src/cards/data-vintage.json.
- src/cubes/vintage-ratings.json: CubeCobra's Elo rating and color identity per card (draft bots and
  suggested builds use them, see src/draft.ts).

The cube changes on CubeCobra over time; rerun this to pick up the current list.
"""
import json, pathlib, urllib.request

CUBE_ID = '3b734d48-beee-4856-bcf3-7ff652da0690'
HERE = pathlib.Path(__file__).resolve().parent
GAME = HERE.parent

req = urllib.request.Request(f'https://cubecobra.com/cube/api/cubeJSON/{CUBE_ID}',
                             headers={'User-Agent': 'hobbit-cube-engine/1.0', 'Accept': 'application/json'})
cube = json.load(urllib.request.urlopen(req))

known = {v['name']: k for k, v in json.loads((GAME / 'src/cards/data.json').read_text()).items()
         if not k.startswith(('basic-', 'token-', 'emblem-'))}

cards, new_ids, ratings = [], [], {}
for c in cube['cards']['mainboard']:
    d = c['details']
    name = d['name']
    key = known.get(name) or f"{d['set']}-{d['collector_number']}".lower()
    cards.append({'name': name, 'key': key})
    ratings[key] = {'elo': round(d.get('elo') or 1200), 'ci': ''.join(d.get('color_identity') or [])}
    if name not in known and key not in new_ids:
        new_ids.append(key)

out = GAME / 'src/cubes/vintage.json'
out.parent.mkdir(exist_ok=True)
out.write_text(json.dumps({
    'name': cube['name'],
    'cubecobra': f'https://cubecobra.com/cube/list/{CUBE_ID}',
    'cards': cards,
}, indent=1, ensure_ascii=False) + '\n')
(GAME / 'src/cubes/vintage-ratings.json').write_text(json.dumps(ratings, separators=(',', ':')))
(HERE / 'vintage-ids.txt').write_text(
    '# Vintage cube cards that need Scryfall data (written by scripts/vintage_cube.py).\n' + '\n'.join(new_ids) + '\n')
print(f"{len(cards)} cards; {len(cards) - len(new_ids)} already known; {len(new_ids)} need data")
