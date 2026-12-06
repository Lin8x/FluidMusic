import re,sys
name=sys.argv[1]
src=open(f'{name}.src.html').read()
src=src.replace(' autofocus="{{ true }}"','')
src=src.replace("homeStations: decoy ? STATIONS.slice(0, 2)","homeStations: decoy ? STATIONS.slice(1, 3)").replace(": STATIONS.slice(0, 4).map((r) => ({ ...r, play",": STATIONS.slice(1, 5).map((r) => ({ ...r, play")
src=src.replace("sStations = decoy ? [] : STATIONS.concat(s.myStations).filter((r) =>","sStations = decoy ? [] : STATIONS.concat(s.myStations).filter((r) => r.id !== 'lib').filter((r) =>")
src=src.replace("fileRows = t.ext ? [","fileRows = (t.ext ? [").replace("{ k: 'AcoustID', v: t.acoustid, font: 'ui-monospace, Menlo, monospace' }].map((r) =>","{ k: 'AcoustID', v: t.acoustid, font: 'ui-monospace, Menlo, monospace' }]).map((r) =>")
TOG='<button class="b" role="switch" aria-checked="{{%s.aria}}" aria-label="{{%s.label}}" onClick="{{%s.flip}}" style="width: 44px; height: 26px; border-radius: 13px; background: {{%s.bg}}; position: relative; flex: none; transition: background .2s"><span style="position: absolute; top: 3px; left: {{%s.left}}; width: 20px; height: 20px; border-radius: 50%%; background: #FFFFFF; transition: left .2s; box-shadow: 0 1px 3px rgba(0,0,0,.4)"></span></button>'
def tog(k): return TOG%((k,)*5)
src=re.sub(r'\{T:(\w+)\}',lambda m:tog(m.group(1)),src)
def row(m):
    k,t,d=m.group(1).split('|')
    desc=f'<div style="color: #98989F; font-size: 13px; margin-top: 3px; line-height: 1.4">{d}</div>' if d else ''
    return f'<div style="display: flex; align-items: center; gap: 16px; padding: 14px 0; border-bottom: 1px solid #2C2C31"><div style="flex: 1; min-width: 0"><div style="font-weight: 600">{t}</div>{desc}</div>{tog(k)}</div>'
src=re.sub(r'\{ROW:([^}]*)\}',row,src)
PTOG='<button class="b" role="switch" aria-checked="{{%s.aria}}" aria-label="{{%s.label}}" onClick="{{%s.flip}}" style="width: 51px; height: 31px; border-radius: 16px; background: {{%s.bg}}; position: relative; flex: none; transition: background .2s"><span style="position: absolute; top: 2px; left: {{%s.left}}; width: 27px; height: 27px; border-radius: 50%%; background: #FFFFFF; transition: left .2s; box-shadow: 0 2px 4px rgba(0,0,0,.3)"></span></button>'
def prow(m):
    k,t,d=m.group(1).split('|')
    desc=f'<div style="color: #98989F; font-size: 13px; margin-top: 2px">{d}</div>' if d else ''
    return f'<div style="display: flex; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 1px solid #2C2C31; min-height: 32px"><div style="flex: 1; min-width: 0"><div style="font-weight: 500">{t}</div>{desc}</div>{PTOG%((k,)*5)}</div>'
src=re.sub(r'\{PROW:([^}]*)\}',prow,src)
VIS=open('/home/user/fm-build/patches/vis.html').read()
src=re.sub(r'\{VIS:(\w+)\}',lambda m:VIS.replace('V.',m.group(1)+'.'),src)
src=src.replace('/*@SHARED@*/',open('/home/user/fm-build/patches/shared.js').read()).replace('/*@SHARED2@*/',open('/home/user/fm-build/patches/shared2.js').read())
src=src.replace('/*@DATA@*/',open('data.js').read())
assert '{PROW' not in src and '{ROW' not in src and '{T:' not in src
open(f'/home/user/fm-canvas/project/{name}.dc.html','w').write(src)
print(name,len(src))
