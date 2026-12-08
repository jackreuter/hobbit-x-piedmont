"""Fetch card data from Scryfall for the ids in scripts/card-ids.txt and write src/cards/data.json.

Run from game/:  python3 scripts/card_data.py
Other lists:     python3 scripts/card_data.py --ids scripts/vintage-ids.txt --out src/cards/data-vintage.json
                 (no basics or tokens are added to those).
Ids are the site's card ids ("{set}-{collector number}"). Stats in the engine come from this file,
so card code never retypes names, costs, types or power/toughness.
"""
import argparse, json, time, urllib.request, pathlib

HERE = pathlib.Path(__file__).resolve().parent
ap = argparse.ArgumentParser()
ap.add_argument('--ids', default=str(HERE / 'card-ids.txt'))
ap.add_argument('--out', default=str(HERE.parent / 'src/cards/data.json'))
args = ap.parse_args()
MAIN_LIST = pathlib.Path(args.ids).resolve() == (HERE / 'card-ids.txt').resolve()
ids = [l.strip() for l in pathlib.Path(args.ids).read_text().splitlines() if l.strip() and not l.startswith('#')]
# Engine keys for basics and tokens -> the printing whose art we show (Hobbit basics and tokens).
EXTRA = {
    'basic-plains': 'hob-189', 'basic-island': 'hob-190', 'basic-swamp': 'hob-191',
    'basic-mountain': 'hob-192', 'basic-forest': 'hob-193',
    'token-treasure': 'thob-12', 'token-human-soldier': 'thob-2', 'token-army': 'thob-3', 'token-warrior': 'ttdm-13',
    # Other tokens: the printed token from the maker's set where there is one (else The Hobbit / a close match).
    'token-ally': 'ttla-8',
    'token-assassin': 'tacr-4',
    'token-axe': 'thob-10',
    'token-bear': 'thob-7',
    'token-bear4': 'ttla-12',
    'token-bird': 'tmoc-5',
    'token-bird-soldier': 'thob-1',
    'token-cadet': 'tfra-1',
    'token-centaur': 'trtr-7',
    'token-citizen': 'tspm-4',
    'token-clue': 'tmkm-18',
    'token-dragon': 'thob-5',
    'token-dwarf': 'thob-6',
    'token-elf': 'thob-8',
    'token-food': 'tltr-24',
    'token-fractal': 'tstx-3',
    'token-germ': 'tnec-3',
    'token-goat': 'tmsc-22',
    'token-goblin': 'tdmr-7',
    'token-kithkin': 'tecl-7',
    'token-mowu': 'tfra-10',
    'token-mutagen': 'ttmt-9',
    'token-pilot': 'tdft-1',
    'token-robot': 'ttmt-10',
    'token-samurai': 'tneo-3',
    'token-soldier': 'tcmm-9',
    'token-spirit': 'tltr-16',
    'token-squirrel': 't2xm-18',
    'token-stone-boulder': 'thob-11',
    'token-treefolk': 'tltc-13',
    'token-wall': 'twar-4',
    'token-wolf': 'thob-9',
    'token-zombie': 'tfdn-15',
}
if MAIN_LIST:
    ids += [v for v in EXTRA.values() if v not in ids]
ENGINE_KW = {'flying', 'reach', 'haste', 'vigilance', 'defender', 'deathtouch', 'lifelink', 'first strike',
             'double strike', 'trample', 'menace', 'hexproof', 'flash', 'indestructible'}
TYPES = ['Creature', 'Artifact', 'Enchantment', 'Instant', 'Sorcery', 'Land', 'Kindred', 'Planeswalker', 'Battle']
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
        # Two-part cards (adventures, transforming cards): the main face is the first half.
        face = c['card_faces'][0] if 'card_faces' in c and (c.get('layout') in ('adventure', 'transform', 'modal_dfc', 'flip') or 'mana_cost' not in c) else c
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
        if c.get('layout') == 'adventure' and len(c.get('card_faces', [])) > 1:
            adv = c['card_faces'][1]
            al, _, ar = adv.get('type_line', '').partition(' — ')
            d['adventure'] = {'name': adv['name'], 'cost': adv.get('mana_cost', ''), 'types': [t for t in TYPES if t in al.split()],
                              'subtypes': ar.split() if ar else [], 'text': adv.get('oracle_text', '')}
        elif 'card_faces' in c and len(c['card_faces']) > 1:
            d['layout'] = c.get('layout')
            d['faces'] = [{'name': f['name'], 'cost': f.get('mana_cost', ''), 'type': f.get('type_line', ''), 'text': f.get('oracle_text', '')} for f in c['card_faces']]
        if 'power' in face:
            d['power'] = int(face['power']) if face['power'].lstrip('-').isdigit() else 0
            d['toughness'] = int(face['toughness']) if face['toughness'].lstrip('-').isdigit() else 0
        if face.get('loyalty', '').isdigit():
            d['loyalty'] = int(face['loyalty'])
        out[key] = d
        # Transforming cards: the back face is a card of its own, '<key>b' (the permanent swaps to it).
        # Modal double-faced cards too ('modalBack'): their back face can be cast or played, with its own cost; one
        # whose front can transform (Jennifer Walters) also gets 'back'.
        modal = c.get('layout') == 'modal_dfc' and len(c.get('card_faces', [])) > 1
        if (c.get('layout') == 'transform' and len(c.get('card_faces', [])) > 1 and key != 'ecl-7') or modal:
            back = c['card_faces'][1]
            bl, _, br = back.get('type_line', '').partition(' — ')
            b = {
                'name': back['name'], 'cost': back.get('mana_cost', '') if modal else '', 'types': [t for t in TYPES if t in bl.split()],
                'supertypes': [t for t in SUPER if t in bl.split()], 'subtypes': br.split() if br else [],
                'text': back.get('oracle_text', ''), 'colors': back.get('colors', []), 'keywords': [],
                'image': back.get('image_uris', {}).get('normal', ''),
            }
            if 'power' in back:
                b['power'] = int(back['power']) if back['power'].lstrip('-').isdigit() else 0
                b['toughness'] = int(back['toughness']) if back['toughness'].lstrip('-').isdigit() else 0
            if back.get('loyalty', '').isdigit():
                b['loyalty'] = int(back['loyalty'])
            if modal:
                b['modalFace'] = True
                d['modalBack'] = key + 'b'
            out[key + 'b'] = b
            if not modal or 'Transform ' in c['card_faces'][0].get('oracle_text', ''):
                d['back'] = key + 'b'
        if key == 'ecl-7':
            back = c['card_faces'][1]
            bl, _, br = back['type_line'].partition(' — ')
            out['ecl-7b'] = {
                'name': back['name'], 'cost': back.get('mana_cost', ''),
                'types': [t for t in TYPES if t in bl.split()],
                'supertypes': [t for t in SUPER if t in bl.split()], 'subtypes': br.split(),
                'text': back.get('oracle_text', ''), 'colors': back['colors'], 'keywords': [],
                'power': int(back['power']), 'toughness': int(back['toughness']),
                'image': back['image_uris']['normal'],
            }
    time.sleep(0.15)

if MAIN_LIST:
    for k, v in EXTRA.items():
        if v in out:
            out[k] = out.pop(v)
pathlib.Path(args.out).write_text(json.dumps(out, indent=1, ensure_ascii=False, sort_keys=True))
print(f'wrote {len(out)} cards')
