import json,collections,sys
d=json.load(open(sys.argv[1])); S=d['stations']
for ln in d['lines']:
  E=[e for e in d['edges'] if e[2]==ln]
  adj=collections.defaultdict(set)
  for a,b,_,m in E: adj[a].add(b); adj[b].add(a)
  if not adj: print('NO EDGES',ln); continue
  seen=set(); comps=0
  for n in adj:
    if n in seen: continue
    comps+=1; st=[n]
    while st:
      x=st.pop()
      if x in seen: continue
      seen.add(x); st+=adj[x]
  ends=[S[n]['n'] for n in adj if len(adj[n])==1]
  print(f'{ln}: {len(adj)} stns, {comps} comp, ends={ends}')
