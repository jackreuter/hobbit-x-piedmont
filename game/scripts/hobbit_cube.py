"""Snapshot the Hobbit cube (the newest "Cube YYYY-MM-DD" tab of the group's Google Sheet) for drafts and deck building.

Run from game/:
    python3 scripts/hobbit_cube.py

Writes:
- src/cubes/hobbit.json: every card in the cube (name + engine key), in the sheet's order.
- src/cubes/hobbit-ratings.json: color identity and a rough rating per card, for draft bots and suggested builds.
  CubeCobra has no ratings for this cube, so these are estimates: rarity, removal, and the sheet's Best / Worst lists.

Reads the sheet only. Cards must already be in src/cards/data.json (see card_data.py); rerun after the cube changes.
"""
import json, pathlib, re, sys, time, urllib.request

HERE = pathlib.Path(__file__).resolve().parent
GAME = HERE.parent
API = re.search(r'const API = "([^"]+)"', (GAME.parent / 'src/page.html').read_text()).group(1)
UA = {'User-Agent': 'hobbit-cube-engine/1.0', 'Accept': 'application/json'}

sheet = json.load(urllib.request.urlopen(urllib.request.Request(API, headers=UA)))
cube = sheet['cube']
data = json.loads((GAME / 'src/cards/data.json').read_text())
key_of = lambda c: f"{c['set']}-{c['num']}".lower()
missing = [c['name'] for c in cube['cards'] if key_of(c) not in data]
if missing:
    sys.exit('Not in src/cards/data.json yet (add them with card_data.py first): ' + ', '.join(missing))

rarity = {}
cards = cube['cards']
for i in range(0, len(cards), 75):
    ids = [{'set': c['set'].lower(), 'collector_number': str(c['num'])} for c in cards[i:i + 75]]
    req = urllib.request.Request('https://api.scryfall.com/cards/collection', data=json.dumps({'identifiers': ids}).encode(),
                                 headers={**UA, 'Content-Type': 'application/json'})
    for d in json.load(urllib.request.urlopen(req))['data']:
        rarity[f"{d['set']}-{d['collector_number']}".lower()] = d['rarity']
    time.sleep(0.15)

BASE = {'common': 1170, 'uncommon': 1220, 'rare': 1290, 'mythic': 1340}
REMOVAL = re.compile(r'(destroy|exile) (up to one )?(other |another )?target|damage to (any |up to one )?(other )?target|target creature gets -', re.I)

def rating(c):
    k = key_of(c)
    if c.get('land'):
        elo = 1130
    else:
        elo = BASE.get(rarity.get(k), 1220) + (50 if REMOVAL.search(data[k].get('text') or '') else 0)
    return elo + (130 if k in sheet['top'] else -130 if k in sheet['bottom'] else 0)

out = GAME / 'src/cubes'
(out / 'hobbit.json').write_text(json.dumps({
    'name': 'Hobbit Cube', 'version': cube['version'],
    'cards': [{'name': data[key_of(c)]['name'], 'key': key_of(c)} for c in cards],
}, indent=1, ensure_ascii=False) + '\n')
(out / 'hobbit-ratings.json').write_text(json.dumps(
    {key_of(c): {'elo': rating(c), 'ci': ''.join(c.get('ci') or [])} for c in cards}, separators=(',', ':')))
print(f"{len(cards)} cards, version {cube['version']}; {len(rarity)} rarities found")
