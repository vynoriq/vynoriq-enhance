"""Wrap the electron-builder installer in our own window. Run after `npx electron-builder --win nsis`:
py -3.12 installer/build.py  ->  release/Vynoriq-Enhance-Setup-<version>.exe (this is the file to publish)"""
import hashlib,json,os,struct,subprocess,sys
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__)));I=os.path.join(R,'installer');os.chdir(R)
ver=json.load(open('package.json',encoding='utf8'))['version'];inner=f'release/Vynoriq Enhance Setup {ver}.exe';out=f'release/Vynoriq-Enhance-Setup-{ver}.exe'
IO=int(sys.argv[1]) if len(sys.argv)>1 else int(open('installer/io_total.txt').read())  # bytes the inner installer writes (for true progress)
N=r'C:\Windows\Microsoft.NET\Framework64\v4.0.30319';cs=r'release\_setup.cs';stub=r'release\_setup.exe'
open(cs,'w',encoding='utf-8-sig').write(open('installer/Setup.cs',encoding='utf8').read().replace('@VER@',ver).replace('@IO@',str(IO)+'L'))
refs=[N+'\\'+x for x in('WPF\\PresentationFramework.dll','WPF\\PresentationCore.dll','WPF\\WindowsBase.dll','System.Xaml.dll','System.Windows.Forms.dll','System.dll','System.Core.dll')]
res=[('installer/ui.xaml','ui.xaml'),('installer/before.jpg','before.jpg'),('installer/after.jpg','after.jpg'),('installer/icon.png','icon.png'),('LICENSES.md','licences.txt')]
r=subprocess.run([N+r'\csc.exe','/nologo','/target:winexe','/platform:x64','/optimize+','/out:'+stub,'/win32icon:build/icon.ico','/win32manifest:installer/app.manifest']+['/r:'+x for x in refs]+[f'/resource:{a},{b}' for a,b in res]+[cs],capture_output=True,text=True)
if r.returncode: sys.exit(r.stdout)
p=open(inner,'rb').read()
open(out,'wb').write(open(stub,'rb').read()+p+hashlib.sha256(p).digest()+struct.pack('<q',len(p))+b'VYNSETUP1')
os.remove(cs);os.remove(stub);print(out,os.path.getsize(out),hashlib.file_digest(open(out,'rb'),'sha256').hexdigest())
