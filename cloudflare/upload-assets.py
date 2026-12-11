# O plano grátis do KV permite 1.000 gravações por dia: só sobem os arquivos que mudaram
# (hashes guardados na chave "__hashes__" do próprio KV).
# Sobe .open-next/assets para o KV (o upload de assets do wrangler não passa pelo proxy desta
# sessão) e gera cloudflare/assets-manifest.json com caminho -> tipo.
import os, sys, json, base64, hashlib, mimetypes, urllib.request, urllib.error
ACC, NS = sys.argv[1], sys.argv[2]
root = '.open-next/assets'
for ext, ct in (('.webp','image/webp'),('.js','text/javascript'),('.mjs','text/javascript'),('.json','application/json'),('.woff2','font/woff2'),('.svg','image/svg+xml'),('.txt','text/plain'),('.map','application/json')):
    mimetypes.add_type(ct, ext)
API = f'https://api.cloudflare.com/client/v4/accounts/{ACC}/storage/kv/namespaces/{NS}'
HDR = {'authorization': 'Bearer proxy-injected'}
try:
    old = json.load(urllib.request.urlopen(urllib.request.Request(API + '/values/__hashes__', headers=HDR)))
except urllib.error.HTTPError:
    old = {}
hashes, sent = {}, 0
manifest, batch, size = {}, [], 0
def flush():
    global batch, size
    if not batch: return
    req = urllib.request.Request(f'https://api.cloudflare.com/client/v4/accounts/{ACC}/storage/kv/namespaces/{NS}/bulk',
        data=json.dumps(batch).encode(), method='PUT', headers={'content-type':'application/json','authorization':'Bearer proxy-injected'})
    r = json.load(urllib.request.urlopen(req))
    assert r['success'], r
    print('ok', len(batch)); batch, size = [], 0
for d, _, fs in os.walk(root):
    for f in fs:
        p = os.path.join(d, f); rel = '/' + os.path.relpath(p, root).replace(os.sep, '/')
        ct = mimetypes.guess_type(f)[0] or 'application/octet-stream'
        if ct.startswith('text/') or ct in ('application/json','image/svg+xml'): ct += '; charset=utf-8'
        manifest[rel] = ct
        b = open(p, 'rb').read()
        hashes[rel] = hashlib.sha256(b).hexdigest()
        if old.get(rel) == hashes[rel]: continue
        sent += 1
        batch.append({'key': rel, 'value': base64.b64encode(b).decode(), 'base64': True}); size += len(b) * 1.4
        if size > 40e6 or len(batch) >= 500: flush()
flush()
if hashes != old:
    batch.append({'key': '__hashes__', 'value': json.dumps(hashes)}); flush()
json.dump(manifest, open('cloudflare/assets-manifest.json', 'w'))
print(len(manifest), 'arquivos,', sent, 'enviados')
