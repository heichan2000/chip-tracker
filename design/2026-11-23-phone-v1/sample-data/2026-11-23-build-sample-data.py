"""Builds the one sample dataset every board and the prototype use. Run: python 2026-11-23-build-sample-data.py (writes 2026-11-23-sample-dataset.json next to it)"""
import json, random
random.seed(7)
REC = {'v1': 'Nov 11', 'v2': 'Nov 16', 'v3': 'Nov 20'}
# LPDN2 history runs before today: (date, fixture, recipe, first id, count)
runs = [('Nov 11','FX-LP-01','v1',1,6),('Nov 12','FX-LP-02','v1',7,6),('Nov 13','FX-LP-01','v1',13,6),
        ('Nov 16','FX-LP-02','v2',19,6),('Nov 18','FX-LP-01','v2',25,6),('Nov 20','FX-LP-02','v3',31,4)]
# outcomes for history chips (id -> (outcome, reason)), reworks (id -> reason, then passed), preset changes (id -> reason)
fails = {3:'Skew over tolerance',5:'Past polish square',8:'Past polish square',10:'Skew over tolerance',12:'Split',
         14:'Past polish square',16:'Skew over tolerance',17:'Heavy damage',            # v1: 8 fails / 18
         20:'Skew over tolerance',23:'Past polish square',27:'Split',29:'Heavy damage'} # v2: 4 fails / 12
reworks = {2:'Skew over tolerance',11:'Skew over tolerance',22:'Skew over tolerance'}
devs = {1:'Chipping showing early',4:'Chipping showing early',9:'Chipping showing early',13:'Removal too slow',15:'Chipping showing early',
        19:'Chipping showing early',24:'Chipping showing early',26:'Removal too slow',28:'Chipping showing early',
        33:'Chipping showing early'}
hist = []
for date, fx, rv, first, n in runs:
    for k in range(n):
        i = first + k; cid = 'LPDN2-%04d' % i
        above = round(125 + random.random() * 50, 1)
        out = 'fail' if i in fails else 'pass'
        reason = fails.get(i, '')
        if reason == 'Past polish square': sw = round(random.uniform(12, 19), 1)
        else: sw = round({'v1': random.uniform(16, 48), 'v2': random.uniform(22, 42), 'v3': random.uniform(24, 37)}[rv], 1)
        gmin = round(20 + (sw - 10) * 0.55 + random.uniform(-2, 2) + (6 if reason == 'Skew over tolerance' else 0), 1)
        hist.append(dict(id=cid, date=date, fx=fx, slot=k + 1, recipe=rv, above=above, out=out, reason=reason,
                         rework=1 if i in reworks else 0, rwReason=reworks.get(i, ''), dev=devs.get(i, ''), sw=sw, gmin=gmin))
# Nov 22 + today chips already in the prototype: add analysis fields for the finished ones
extra = {'LPDN2-0035': dict(recipe='v3', sw=31.4, gmin=31.9, out='pass'), 'LPDN2-0036': dict(recipe='v3', sw=28.7, gmin=30.2, out='pass'),
         'LPDN2-0037': dict(recipe='v3', sw=17.2, gmin=24.8, out='fail', reason='Past polish square')}
# Iceman history run (Nov 22, FX-ICE-02): ICE-0117..0132; 0126 done, 0127 waiting check-out are already in the prototype
ice = []
for k in range(16):
    i = 117 + k; cid = 'ICE-%04d' % i
    if cid in ('ICE-0126', 'ICE-0127'): continue
    ice.append(dict(id=cid, date='Nov 22', fx='FX-ICE-02', slot=k + 1, above=round(125 + random.random() * 45, 1),
                    out='fail' if i == 129 else 'pass', reason='Heavy damage' if i == 129 else ''))

# ---------- derived numbers ----------
cur_v3 = ['LPDN2-0035','LPDN2-0036','LPDN2-0037','LPDN2-0039','LPDN2-0041','LPDN2-0042','LPDN2-0043','LPDN2-0044','LPDN2-0045','LPDN2-0046']
fin = [(h['recipe'], h['out']) for h in hist] + [(e['recipe'], e['out']) for e in extra.values()] + [('v3', 'fail')]  # 0042 split
pf = {}
for rv, o in fin:
    a = pf.setdefault(rv, [0, 0]); a[1] += 1; a[0] += (o == 'pass')
events = [h['reason'] for h in hist if h['out'] == 'fail'] + [h['rwReason'] for h in hist if h['rework']]
events += ['Past polish square', 'Split', 'Skew over tolerance', 'Skew over tolerance']  # 0037, 0042, 0039, 0045
par = {}
for r in events: par[r] = par.get(r, 0) + 1
chips_per_recipe = {rv: sum(1 for h in hist if h['recipe'] == rv) for rv in REC}; chips_per_recipe['v3'] += len(cur_v3)
dev_per_recipe = {}
for h in hist:
    if h['dev']: dev_per_recipe.setdefault(h['recipe'], {}).setdefault(h['dev'], 0); dev_per_recipe[h['recipe']][h['dev']] += 1
scatter = [dict(id=h['id'], sw=h['sw'], g=h['gmin'], f=h['out'] == 'fail') for h in hist] + \
          [dict(id=k, sw=v['sw'], g=v['gmin'], f=v['out'] == 'fail') for k, v in extra.items()]
data = dict(recipes=REC, hist=hist, extra=extra, ice=ice,
            stats=dict(pf={k: dict(rate=round(100 * a[0] / a[1]), n=a[1]) for k, a in sorted(pf.items())},
                       pareto=sorted(par.items(), key=lambda x: -x[1]), events=len(events),
                       chipsPerRecipe=chips_per_recipe, devPerRecipe=dev_per_recipe, scatterN=len(scatter)),
            scatter=scatter)
json.dump(data, open('2026-11-23-sample-dataset.json', 'w'), indent=1)
s = data['stats']
print('pass rate', s['pf']); print('pareto', s['pareto'], 'events', s['events'])
print('chips/recipe', s['chipsPerRecipe']); print('dev/recipe', s['devPerRecipe']); print('scatter n', s['scatterN'])
print('LPDN2 total', len(hist) + 17, '| Iceman total', len(ice) + 2 + 16, '| all', len(hist) + 17 + len(ice) + 2 + 16)
