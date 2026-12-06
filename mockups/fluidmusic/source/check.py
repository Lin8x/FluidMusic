import re,sys,subprocess,json
f=sys.argv[1]; s=open(f).read()
tpl=s.split('<script type="text/x-dc"')[0]
aliases=set(re.findall(r'<sc-for[^>]*as="(\w+)"',tpl))|{'$index'}
holes=set(m.split('.')[0].strip() for m in re.findall(r'\{\{\s*([\w$.]+)\s*\}\}',tpl))
need=sorted(h for h in holes if h not in aliases and h not in ('true','false'))
json.dump(need,open('/tmp/need.json','w'))
