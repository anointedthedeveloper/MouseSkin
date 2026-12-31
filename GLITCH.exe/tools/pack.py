"""Builds the Windows programs. Needs mono-mcs and Pillow.
  python3 tools/pack.py dist [extra mcs flags]
    dist/GLITCH.exe         portable live engine, frames inside
    dist/GLITCH-Setup.exe   installer: all cursors, engine and uninstaller inside
"""
import glob, os, subprocess, sys, tempfile, zipfile
from PIL import Image
out, tmp, extra = os.path.abspath(sys.argv[1]), tempfile.mkdtemp(), sys.argv[2:]
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')); os.makedirs(out, exist_ok=True)
T = lambda n: os.path.join(tmp, n)
PRESETS = ('subtle', 'corrupted', 'unstable')
Image.open('engine/atlas/corrupted-128.png').crop((0, 0, 128, 128)).save(T('app.ico'), sizes=[(16, 16), (32, 32), (48, 48), (128, 128)])

def compile(target, sources, payload=None):
    refs = ['-r:System.' + r for r in ('Web.Extensions', 'Windows.Forms', 'Drawing', 'IO.Compression')]
    res = ['-resource:' + payload + ',payload.zip'] if payload else []
    subprocess.check_call(['mcs', '-langversion:5', '-sdk:4.5', '-optimize+', '-target:winexe', '-win32icon:' + T('app.ico'), '-out:' + target] + refs + res + extra + ['engine/' + s for s in sources])

def pack(name, files):
    with zipfile.ZipFile(T(name), 'w', zipfile.ZIP_DEFLATED) as z:
        for f, a in files: z.write(f, a)
    return T(name)

atlas = [(f, f) for p in PRESETS for f in sorted(glob.glob('engine/atlas/%s-*.png' % p))] + [('engine/atlas/atlas.json',) * 2]
cursors = [(f, f) for p in PRESETS for f in sorted(glob.glob('cursors/%s/*.ani' % p) + glob.glob('cursors/%s/static/*.cur' % p))]
loaders = [c for c in cursors if '/03-' in c[0] or '/04-' in c[0]]      # the engine reads only these from cursor files
compile(T('GlitchLive.exe'), ['GlitchLive.cs', 'Scheme.cs'])
compile(T('Uninstall.exe'), ['Setup.cs', 'Scheme.cs'])
compile(os.path.join(out, 'GLITCH.exe'), ['GlitchLive.cs', 'Scheme.cs'], pack('portable.zip', atlas + loaders))
compile(os.path.join(out, 'GLITCH-Setup.exe'), ['Setup.cs', 'Scheme.cs'], pack('setup.zip', atlas + cursors + [(T('GlitchLive.exe'), 'engine/GlitchLive.exe'), (T('Uninstall.exe'), 'Uninstall.exe')]))
for n in ('GLITCH.exe', 'GLITCH-Setup.exe'): print(n, os.path.getsize(os.path.join(out, n)))
