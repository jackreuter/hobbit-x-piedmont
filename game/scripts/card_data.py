"""Fetch card data from Scryfall for the ids in scripts/card-ids.txt and write src/cards/data.json.

Run from game/:  python3 scripts/card_data.py
Ids are the site's card ids ("{set}-{collector number}"). Stats in the engine come from this file,
so card code never retypes names, costs, types or power/toughness.
"""
import json, time, urllib.request, pathlib

HERE = pathlib.Path(__file__).resolve().parent
ids = [l.strip() for l in (HERE / 'card-ids.txt').read_text().splitlines() if l.strip() and not l.startswith('#')]
ENGINE_KW = {'flying', 'reach', 'haste', 'vigilance', 'defender', 'deathtouch', 'lifelink', 'first strike',
             'double strike', 'trample', 'menace', 'hexproof', 'flash', 'indestructible'}
TYPES = ['Creature', 'Artifact', 'Enchantment', 'Instant', 'Sorcery', 'Land', 'Kindred']
SUPER = ['Legendary', 'Basic', 'Snow']

def ident(i):
    s, n = i.split('-', 1)
    return {'set': s, 'collector_number': n.upper() if s == 'plst' else n}

out = {}
for k in range(0, len(ids), 75):
    body = json.dumps({'identifiers': [ident(i) for i in ids[k:k + 75]]}).encode()
    req = urllib.request.Request('https://api.scryfall.com/cards/collection', data=body,
                                 headers={'Content-Type': 'application/json', 'Accept': 'application/json',
                                          'User-Agent': 'hobbit-cube-engine/1.0'})
    res = json.load(urllib.request.urlopen(req))
    if res.get('not_found'):
        print('not found:', res['not_found'])
    for c in res['data']:
        key = f"{c['set']}-{c['collector_number'].lower()}"
        face = c['card_faces'][0] if 'card_faces' in c and 'mana_cost' not in c else c
        tl = face.get('type_line', c['type_line'])
        left, _, right = tl.partition(' — ')
        d = {
            'name': face.get('name', c['name']),
            'cost': face.get('mana_cost', ''),
            'types': [t for t in TYPES if t in left.split()],
            'supertypes': [t for t in SUPER if t in left.split()],
            'subtypes': right.split() if right else [],
            'text': face.get('oracle_text', c.get('oracle_text', '')),
            'keywords': sorted(k.lower() for k in c.get('keywords', []) if k.lower() in ENGINE_KW),
            'image': (c.get('image_uris') or c['card_faces'][0].get('image_uris', {})).get('normal', ''),
        }
        if 'power' in face:
            d['power'] = int(face['power']) if face['power'].lstrip('-').isdigit() else 0
            d['toughness'] = int(face['toughness']) if face['toughness'].lstrip('-').isdigit() else 0
        out[key] = d
    time.sleep(0.15)

(HERE.parent / 'src/cards/data.json').write_text(json.dumps(out, indent=1, ensure_ascii=False, sort_keys=True))
print(f'wrote {len(out)} cards')
