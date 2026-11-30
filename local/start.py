"""One-command local mode. Audio is processed on this computer; only packages/weights are downloaded."""
import os, subprocess, sys, venv, webbrowser, threading, urllib.request, time
from pathlib import Path

ROOT=Path(__file__).resolve().parent
if not (3,9) <= sys.version_info[:2] <= (3,13):
    print('需要 Python 3.9–3.13（推荐 3.11 / 3.12）。')
    raise SystemExit(1)
base=ROOT.parent/'.venv'
exe=base/('Scripts/python.exe' if os.name=='nt' else 'bin/python')
if not exe.exists(): venv.EnvBuilder(with_pip=True).create(base)
res=subprocess.run([str(exe),'-c','import faster_whisper'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
if res.returncode:
    print('首次运行：安装本地歌词识别依赖，需要联网。',flush=True)
    subprocess.run([str(exe),'-m','pip','install','faster-whisper==1.2.1'],check=True)
os.environ.setdefault('LYRICS_MODEL','base')
port=os.environ.get('PORT','8000')
url=f'http://127.0.0.1:{port}/'
def open_when_ready():
    for _ in range(50):
        try:
            with urllib.request.urlopen(url+'api/status',timeout=1) as r:
                if r.status==200: webbrowser.open(url); return
        except OSError:
            time.sleep(.2)
print('打开练习室：'+url,flush=True)
threading.Thread(target=open_when_ready,daemon=True).start()
raise SystemExit(subprocess.call([str(exe),str(ROOT/'server.py')],cwd=ROOT))
