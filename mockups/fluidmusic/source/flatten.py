import os,shutil,re
SRC='/home/user/fm-proto/'; OUT='/home/user/fm-mock/'
if os.path.exists(OUT): shutil.rmtree(OUT)
os.makedirs(OUT)
shutil.copytree(SRC+'images',OUT+'images')
css='\n\n'.join(f'/* ---- {n} ---- */\n'+open(SRC+'css/'+n).read() for n in ['shell.css','apps.css'])
open(OUT+'styles.css','w').write('/* FluidMusic mockup styles. */\n'+css)
js='\n\n'.join(f'/* ---- {n} ---- */\n'+open(SRC+'js/'+n).read() for n in ['engine.js','data.js','apps.js','main.js'])
open(OUT+'app.js','w').write('/* FluidMusic mockup: a tiny template engine, the made-up library, the three apps and the page shell. */\n'+js)
idx=open(SRC+'index.html').read()
idx=idx.replace('<link rel="stylesheet" href="css/shell.css">\n<link rel="stylesheet" href="css/apps.css">','<link rel="stylesheet" href="styles.css">')
idx=idx.replace('<script src="js/engine.js"></script>\n<script src="js/data.js"></script>\n<script src="js/apps.js"></script>\n<script src="js/main.js"></script>','<script src="app.js"></script>')
assert 'css/' not in idx and 'js/' not in re.sub(r'https?://\S+','',idx), 'refs left'
open(OUT+'index.html','w').write(idx)
print({k:os.path.getsize(OUT+k) for k in ['index.html','styles.css','app.js']}, len(os.listdir(OUT+'images')))
