import shutil,os,sys
VER=sys.argv[1]
R='/home/claude/desktop/app/';S='/home/claude/mobile/src/';W='/home/claude/mobile/app/www/'
h=open(R+'index.html',encoding='utf-8').read()
vp='<meta name="viewport" content="width=device-width, initial-scale=1">'
assert vp in h
h=h.replace(vp,'<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n<meta name="theme-color" content="#2563EB">',1)
h=h.replace('</style>',open(S+'mobile.css',encoding='utf-8').read()+'\n</style>',1)
i=h.index('<script>')
pre=f'<script>window.BB_MOBILE_VER="{VER}"</script>\n<script src="exceljs.min.js" defer></script>\n<script>\n'+open(S+'gdrive-native.js',encoding='utf-8').read()+'\n</script>\n'
h=h[:i]+pre+h[i:]
h=h.replace('</body>','<script>\n'+open(S+'mobile-native.js',encoding='utf-8').read()+'\n</script>\n</body>',1)
os.makedirs(W,exist_ok=True)
open(W+'index.html','w',encoding='utf-8').write(h)
for f in ['fonts.css']: shutil.copy(R+f,W)
if os.path.exists(W+'fonts'):shutil.rmtree(W+'fonts')
shutil.copytree(R+'fonts',W+'fonts')
shutil.copy('/home/claude/desktop/node_modules/exceljs/dist/exceljs.min.js',W)
print('built',VER,len(h))
