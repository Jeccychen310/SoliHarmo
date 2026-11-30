"""Local-only Demo server; optional Gradio adapter."""
import base64, io, json, os, re, tempfile, threading, uuid, wave, shutil, subprocess
from urllib.request import Request, urlopen
from urllib.parse import urlsplit, parse_qs, unquote
import importlib.util
from urllib.error import HTTPError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / 'web'
URL = os.getenv('HARMONIZER_URL', '').strip()
MODEL = os.getenv('HARMONIZER_VOICE', '').strip()
MODEL_LOCK = threading.Lock()
LYRICS_MODEL = os.getenv('LYRICS_MODEL', 'base' if importlib.util.find_spec('faster_whisper') else '').strip()
LYRICS_LANG = os.getenv('LYRICS_LANG', '').strip() or None
LYRICS_LOCK = threading.Lock()
lyric_engine = None
OPENAI_KEY=os.getenv('OPENAI_API_KEY','').strip()
CLOUD_MODEL='gpt-transcribe'
CLOUD_LIMIT=threading.BoundedSemaphore(3)
PUBLIC_FILES = frozenset({
    '/story.js', '/story.css', '/xiaoman.js', '/xiaoman.css', '/tempo.js', '/studio-extras.js', '/manifest.webmanifest', '/guide.js', '/guide.css', '/learning.js', '/learning.css', '/discovery.js', '/discovery.css', '/product.html', '/product.md', '/flow.html', '/theme.css', '/workflow.css', '/diary.js', '/app.js', '/home.js',
    '/asr-worker.js', '/mic-meter.js', '/harmony-lyrics.js',
    '/audio-engine.js', '/audio-worker.js', '/audio-pipeline.js', '/voice-humanizer.js',
    '/harmony-rules.js', '/noise-engine.js', '/pitch-engine.js',
    '/vendor/rnnoise/rnnoise.mjs', '/vendor/rnnoise/LICENSE-APACHE-2.0.txt',
    '/vendor/rnnoise/LICENSE-RNNOISE.txt', '/vendor/rnnoise/NOTICE.txt',
    '/vendor/signalsmith-stretch-1.3.2.js', '/vendor/signalsmith-license.txt',
    '/vendor/signalsmith-notice.txt',
})

class Handler(BaseHTTPRequestHandler):
    def send(self, payload, mime='text/plain; charset=utf-8', status=200):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        try:
            if self.command != 'HEAD':
                self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        route = unquote(urlsplit(self.path).path)
        if route in ('/', '/index.html'):
            self.send((ROOT/'index.html').read_bytes(), 'text/html; charset=utf-8')
        elif route == '/api/status':
            self.send(json.dumps({'app': 'soliharmo', 'harmonizer': bool(URL and MODEL), 'lyrics': bool(LYRICS_MODEL), 'cloudLyrics': bool(OPENAI_KEY), 'decode': bool(shutil.which('ffmpeg'))}).encode(), 'application/json')
        elif route in PUBLIC_FILES or re.fullmatch(r'/assets/[a-z0-9-]+\.(?:svg|png|jpg|lrc|m4a|mp3|wav|ogg|flac)', route):
            file = (ROOT / route.lstrip('/')).resolve()
            types = {'.html': 'text/html; charset=utf-8', '.webmanifest': 'application/manifest+json', '.md': 'text/plain; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
                     '.mjs': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
                     '.lrc': 'text/plain; charset=utf-8', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg',
                     '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac'}
            if file.is_relative_to(ROOT.resolve()) and file.is_file() and file.suffix in types:
                self.send(file.read_bytes(), types[file.suffix])
            else:
                self.send(b'Not found', status=404)
        else:
            self.send(b'Not found', status=404)

    def do_HEAD(self):
        self.do_GET()

    def decode_backing(self):
        ffmpeg=shutil.which('ffmpeg')
        if not ffmpeg:
            self.send('此设备未安装 FFmpeg。请改用 MP3 或 WAV 文件。'.encode(),status=503);return
        try:
            n=int(self.headers.get('Content-Length','0'))
            if not 0<n<=55_000_000 or self.headers.get_content_type()!='application/octet-stream':
                raise ValueError()
            with tempfile.TemporaryDirectory(prefix='duet-backing-') as tmp:
                source=Path(tmp)/'input.audio'
                out=Path(tmp)/'backing.wav'
                with source.open('wb') as f:
                    remaining=n
                    while remaining:
                        chunk=self.rfile.read(min(remaining,65536))
                        if not chunk: raise ValueError()
                        f.write(chunk);remaining-=len(chunk)
                subprocess.run([ffmpeg,'-nostdin','-loglevel','error','-protocol_whitelist','file,pipe','-format_whitelist','mov,mp3,wav,flac,ogg,matroska,webm,aac,aiff','-i',str(source),'-map','0:a:0','-vn','-t','900','-ac','1','-ar','24000','-c:a','pcm_s16le',str(out)],check=True,capture_output=True,timeout=60)
                self.send(out.read_bytes(),'audio/wav')
        except (OSError, ValueError, subprocess.SubprocessError):
            self.send('无法读取此伴奏，建议转换成 MP3 或 WAV 后重试。'.encode(),status=400)

    def do_POST(self):
        global lyric_engine
        if self.path == '/api/decode-backing':
            self.decode_backing()
            return
        parsed=urlsplit(self.path)
        path=parsed.path
        requested=parse_qs(parsed.query).get('lang',[''])[0]
        lang=requested if requested in ('en','zh') else LYRICS_LANG
        cloud = path == '/api/lyrics/cloud'
        lyrics = path == '/api/lyrics' or cloud
        if path not in ('/api/harmonize','/api/lyrics','/api/lyrics/cloud'):
            self.send(b'Not found', status=404)
            return
        if cloud and not OPENAI_KEY:
            self.send('未配置 OpenAI API。'.encode(), status=503)
            return
        if lyrics and not cloud and not LYRICS_MODEL:
            self.send('未配置本地歌词识别。'.encode(), status=503)
            return
        if not lyrics and (not URL or not MODEL):
            self.send('未配置 AI Harmonizer 服务。'.encode(), status=503)
            return
        try:
            n = int(self.headers.get('Content-Length', '0'))
            if self.headers.get_content_type() != 'audio/wav' or not 44 < n <= 4_320_044:
                raise ValueError()
            payload = self.rfile.read(n)
            with wave.open(io.BytesIO(payload), 'rb') as w:
                if (w.getnchannels(), w.getsampwidth(), w.getframerate()) != (1,2,24000) or not 12000 <= w.getnframes() <= 2160000 or len(w.readframes(w.getnframes())) != w.getnframes()*2:
                    raise ValueError()
        except (ValueError, EOFError, wave.Error):
            self.send('需要 0.5–90 秒的 24 kHz 单声道 PCM WAV。'.encode(), status=400)
            return
        if cloud:
            if not CLOUD_LIMIT.acquire(blocking=False):
                self.send('识别处理中，请稍后。'.encode(), status=429)
                return
            try:
                boundary='DuetLyrics'+uuid.uuid4().hex
                fields=[('model',CLOUD_MODEL),('prompt','Transcribe only the words actually audible in this short solo singing clip. Keep the original language. Do not complete, guess, translate, or add missing words. Return nothing for humming or unintelligible content.')]
                if LYRICS_LANG:
                    fields.append(('languages[]',LYRICS_LANG))
                body=b''.join((f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n').encode() for name,value in fields)
                body+=(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="phrase.wav"\r\nContent-Type: audio/wav\r\n\r\n').encode()+payload+f'\r\n--{boundary}--\r\n'.encode()
                req=Request('https://api.openai.com/v1/audio/transcriptions',data=body,headers={'Authorization':f'Bearer {OPENAI_KEY}','Content-Type':'multipart/form-data; boundary='+boundary},method='POST')
                with urlopen(req,timeout=75) as response:
                    transcript=json.loads(response.read(2_000_000))
                self.send(json.dumps({'text':str(transcript.get('text',''))[:500]},ensure_ascii=False).encode(),'application/json; charset=utf-8')
            except HTTPError as e:
                self.log_error('Transcription API status %s',e.code)
                self.send('OpenAI 歌词识别失败：请检查服务端配置、模型权限或额度。'.encode(),status=502)
            except (OSError, ValueError):
                self.send('OpenAI 歌词识别超时或响应无效。'.encode(),status=502)
            finally:
                CLOUD_LIMIT.release()
            return
        if lyrics:
            if not LYRICS_LOCK.acquire(blocking=False):
                self.send('正在处理上一段，请稍后。'.encode(), status=429)
                return
            try:
                if lyric_engine is None:
                    from faster_whisper import WhisperModel
                    lyric_engine = WhisperModel(LYRICS_MODEL, device='cpu', compute_type='int8', cpu_threads=max(1,min(5,os.cpu_count() or 1)))
                import numpy as np
                # Browser sends known PCM: avoid PyAV codec/version differences locally.
                with wave.open(io.BytesIO(payload),'rb') as w:
                    pcm=np.frombuffer(w.readframes(w.getnframes()), dtype='<i2').astype(np.float32)/32768
                dst=np.arange(round(len(pcm)*2/3),dtype=np.float64)*1.5
                pcm16=np.interp(dst,np.arange(len(pcm)),pcm).astype(np.float32)
                segments, _ = lyric_engine.transcribe(pcm16, language=lang, beam_size=5, condition_on_previous_text=False, word_timestamps=True)
                rows = [{'a': round(seg.start, 2), 'b': round(seg.end, 2), 'text': seg.text.strip(), 'words': [{'a': round(w.start, 3), 'b': round(w.end, 3), 'text': w.word.strip()} for w in (seg.words or []) if w.word.strip() and w.start is not None and w.end is not None and w.end > w.start]} for seg in segments if seg.text.strip()]
                self.send(json.dumps({'lines': rows}, ensure_ascii=False).encode(), 'application/json; charset=utf-8')
            except Exception as e:
                self.log_error('%r',e)
                self.send('歌词提取失败：请检查 faster-whisper、模型下载及服务日志。'.encode(), status=502)
            finally:
                LYRICS_LOCK.release()
            return
        if not MODEL_LOCK.acquire(blocking=False):
            self.send('模型正在处理上一段录音，请稍后再试。'.encode(), status=429)
            return
        try:
            from gradio_client import Client, handle_file
            with tempfile.TemporaryDirectory(prefix='duet-') as temp:
                root=Path(temp)
                source=root/'reference.wav'
                source.write_bytes(payload)
                client=Client(URL, verbose=False, download_files=str(root))
                result=client.predict(MODEL, str(source) if client.protocol == 'ws' else handle_file(str(source)), 0, 0.5, api_name='/harmonizer')
                if not isinstance(result,(tuple,list)) or not result or not str(result[0]).startswith('harmony_tracks_v2:'):
                    raise RuntimeError('未检测到多声部补丁；请按 README 更新并重启引擎。')
                count=int(str(result[0]).split(':',1)[1])
                tracks=[]
                for i, output in enumerate(result[1:],1):
                    if isinstance(output,dict): output=output.get('path')
                    if not output: continue
                    file=Path(output).resolve()
                    if not file.is_relative_to(root) or not file.is_file() or not 44 < file.stat().st_size <= 32_000_000:
                        self.log_error('Ignoring invalid output stem %s',i)
                        continue
                    tracks.append({'id':f'voice-{i}', 'label':f'和声 {i}', 'audio':base64.b64encode(file.read_bytes()).decode('ascii')})
                if not tracks:
                    raise RuntimeError('模型没有返回可用的独立和声文件。')
                self.send(json.dumps({'tracks':tracks,'expected':count},ensure_ascii=False).encode(),'application/json; charset=utf-8')
        except (ImportError, RuntimeError) as e:
            text=str(e) if isinstance(e, RuntimeError) and str(e).startswith(('未检测','模型没有')) else '模型调用失败：检查 gradio_client、引擎地址、音色文件和服务日志。'
            self.log_error('%r',e)
            self.send(text.encode(), status=502)
        except Exception as e:
            self.log_error('%r',e)
            self.send('模型调用失败：检查音色文件、录音音高和引擎日志。'.encode(), status=502)
        finally:
            MODEL_LOCK.release()

if __name__ == '__main__':
    port = int(os.getenv('PORT','8000'))
    print(f'SoliHarmo: http://localhost:{port}', flush=True)
    ThreadingHTTPServer(('127.0.0.1',port), Handler).serve_forever()
