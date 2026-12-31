"""Builds the single-file GLITCH.exe (needs mono-mcs and Pillow): python3 tools/pack.py <output.exe> [extra mcs flags]"""
import glob, os, subprocess, sys, tempfile, zipfile
from PIL import Image
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
out, tmp = sys.argv[1], tempfile.mkdtemp()
z, ico = os.path.join(tmp, 'payload.zip'), os.path.join(tmp, 'app.ico')
files = ['engine/atlas/atlas.json']
for p in ('subtle', 'corrupted', 'unstable'):      # the engine reads the loaders from cursor files, the rest from the atlas
    files += sorted(glob.glob('engine/atlas/%s-*.png' % p)) + sorted(glob.glob('cursors/%s/0[34]-*.ani' % p)) + sorted(glob.glob('cursors/%s/static/0[34]-*.cur' % p))
with zipfile.ZipFile(z, 'w', zipfile.ZIP_DEFLATED) as a:
    for f in files: a.write(f)
Image.open('engine/atlas/corrupted-128.png').crop((0, 0, 128, 128)).save(ico, sizes=[(16, 16), (32, 32), (48, 48), (128, 128)])
subprocess.check_call(['mcs', '-langversion:5', '-sdk:4.5', '-optimize+', '-target:winexe', '-win32icon:' + ico, '-resource:' + z + ',payload.zip', '-out:' + out]
    + ['-r:System.' + r for r in ('Web.Extensions', 'Windows.Forms', 'Drawing', 'IO.Compression')] + sys.argv[2:] + ['engine/GlitchLive.cs'])
print(out, os.path.getsize(out), 'bytes,', len(files), 'files inside')
