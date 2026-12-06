import re,os
P='/home/user/fm-canvas/project/'
OUT='/home/user/fm-proto/'
data=open('data.js').read()
names={'salt':'salt','paper':'paper','quiet':'quiet','juniper':'juniper','brandt':'brandt','neon':'neon','glass':'glass','liked':'liked','late':'latenight','focus':'focus','repeat':'onrepeat','radio':'radio','libradio':'libradio','vUnder':'vid_underpass'}
blobmap={}
for k,v in re.findall(r"(\w+):'/_blob/([0-9a-f]+)'",data.split('const ALBUMS')[0]):
    blobmap[v]='images/'+names.get(k,k)+'.jpg'
def fiximg(s):
    return re.sub(r'/_blob/([0-9a-f]+)',lambda m:blobmap[m.group(1)],s)
open(OUT+'js/data.js','w').write('/* Sample library: every name, cover and number here is made up. */\n'+fiximg(data))
TMAP={'5E5CE6':'var(--accent)','B8B7FF':'var(--accent-ink)','9C9AFF':'var(--accent-ink)','D4D3FF':'var(--accent-ink)','7D7BFF':'var(--accent-ink)','3B39B8':'color-mix(in srgb, var(--accent) 65%, #000000)',
 '141416':'var(--bg)','0E0E10':'var(--bg)','0B0B0D':'var(--bg)','0C0C0E':'var(--bg)','1B1B1F':'var(--side)','1C1C20':'var(--bar)','18181B':'var(--panel)','1F1F23':'var(--card)','1C1C1F':'var(--card)',
 '26262B':'var(--ctl)','232327':'var(--ctl)','2A2A2F':'var(--ctl)','2C2C31':'var(--line)','222226':'var(--line)','3A3A3F':'var(--line2)','F5F5F7':'var(--ink)','98989F':'var(--muted)','8E8E93':'var(--muted)','C7C7CC':'var(--ink2)','D1D1D6':'var(--ink2)'}
HEX=re.compile(r'#([0-9A-Fa-f]{6})\b')
RGBA=re.compile(r'rgba\(94,\s*92,\s*230,\s*([.\d]+)\)')
def tcol(s):
    s=HEX.sub(lambda m:TMAP.get(m.group(1).upper(),m.group(0)),s)
    s=RGBA.sub(lambda m:'color-mix(in srgb, var(--accent) '+str(round(float(m.group(1))*100))+'%, transparent)',s)
    return WHITE.sub(lambda m:'color-mix(in srgb, var(--ink) '+str(round(float(m.group(1))*100))+'%, transparent)',s) if TINT[0] else s
WHITE=re.compile(r'rgba\(255,\s*255,\s*255,\s*([.\d]+)\)')
TINT=[False]
def theme_tpl(t): return re.sub(r'style="([^"]*)"',lambda m:'style="'+tcol(m.group(1))+'"',t)
def theme_code(c): return re.sub(r"'(#[0-9A-Fa-f]{6}|rgba\((?:94,92,230|255,255,255),[.\d]+\))'",lambda m:"'"+tcol(m.group(1))+"'",c)
apps=[('DesktopApp','d'),('PhoneApp','p'),('TVApp','t'),('MobileRewind','rw')]
css=[]; tpls=[]; js=[]
for name,pre in apps:
    s=open(P+name+'.dc.html').read()
    helm=re.search(r'<helmet>(.*?)</helmet>',s,re.S).group(1)
    style=re.search(r'<style>(.*?)</style>',helm,re.S).group(1)
    tpl=re.search(r'</helmet>(.*)</x-dc>',s,re.S).group(1)
    code=re.search(r'data-dc-script[^>]*>(.*)</script>',s,re.S).group(1).replace(data,'')
    kf=set(re.findall(r'@keyframes (\w+)',style))
    for k in sorted(kf,key=len,reverse=True):
        nk=pre+k[2:] if k.startswith('fm') else pre+k
        style=re.sub(r'\b'+k+r'\b',nk,style); tpl=re.sub(r'\b'+k+r'\b',nk,tpl); code=re.sub(r'\b'+k+r'\b',nk,code)
    style=re.sub(r'body\{[^}]*\}','',style)
    style=re.sub(r'a\{color:[^}]*\}a:hover\{[^}]*\}','',style)
    TINT[0]=name in ('DesktopApp','PhoneApp')
    if name!='MobileRewind': style=tcol(style)
    css.append(f'/* {name} */\n'+style.strip())
    tpl=fiximg(tpl)
    if name!='MobileRewind': tpl=theme_tpl(tpl); code=theme_code(code)
    tpl=re.sub(r'<img([^>]*?) src="',r'<img\1 x-src="',tpl)
    if name=='DesktopApp':
        assert "rootH: dev === 'tablet' ? '100%' : '100vh', rootMinH: dev === 'tablet' ? '0' : '680px'" in code
        code=code.replace("rootH: dev === 'tablet' ? '100%' : '100vh', rootMinH: dev === 'tablet' ? '0' : '680px'","rootH: '100%', rootMinH: '0'")
    tpls.append(f'<template id="tpl-{name}">{tpl.strip()}</template>')
    code=fiximg(code).replace('class Component extends DCLogic',f'class {name} extends DCLogic')
    js.append(code.strip()+f"\nFM.define('{name}', 'tpl-{name}', {name});")
open(OUT+'css/apps.css','w').write('\n\n'.join(css)+'\n')
open(OUT+'js/apps.js','w').write('/* The three FluidMusic apps and the Rewind story. */\n'+'\n\n'.join(js)+'\n')
idx=open('index.shell.html').read().replace('<!--TEMPLATES-->','\n'.join(tpls))
open(OUT+'index.html','w').write(idx)
print({k:os.path.getsize(OUT+k) for k in ['index.html','css/apps.css','js/apps.js','js/data.js']})
