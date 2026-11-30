/* Public cloud entrypoint. Audio processing and recording storage remain in the browser. */
import { libraryAPI } from './library.js';
const STATUS = Object.freeze({
  app: 'duet-studio-pixel',
  hosting: 'cloud-worker',
  audioProcessing: 'browser',
  recordingStorage: 'browser',
  catalogStorage: 'cloud',
  harmonizer: false,
  lyrics: false,
  cloudLyrics: false,
  decode: false,
});

const OPTIONAL_APIS = Object.freeze({
  '/api/lyrics': '尚未配置服务器歌词识别。请使用浏览器识别，或跳过识别后按范围加和声。',
  '/api/lyrics/cloud': '尚未配置云端歌词识别。请使用浏览器识别。',
  '/api/harmonize': '尚未配置外部和声模型。请使用页面内的本地和声。',
  '/api/decode-backing': '云端未配置音频格式转换。请使用浏览器支持的 MP3 或 WAV 文件。',
});

function headers(type, cache = 'no-store') {
  return new Headers({
    'Content-Type': type,
    'Cache-Control': cache,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)',
  });
}

function reply(body, status = 200, method = 'GET', extra = {}) {
  const h = headers('text/plain; charset=utf-8');
  for (const [name, value] of Object.entries(extra)) h.set(name, value);
  h.set('Content-Length', String(new TextEncoder().encode(body).byteLength));
  return new Response(method === 'HEAD' ? null : body, { status, headers: h });
}

function json(value, method) {
  return reply(JSON.stringify(value), 200, method, { 'Content-Type': 'application/json; charset=utf-8' });
}

function assetBody(asset) {
  if (asset.encoding !== 'base64') return asset.body;
  const binary = atob(asset.body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function createWorker(assets = Object.create(null)) {
  return {
    async fetch(request, env = {}) {
      const method = request.method.toUpperCase();
      let pathname;
      try {
        pathname = decodeURIComponent(new URL(request.url).pathname);
      } catch {
        return reply('Invalid request path', 400, method);
      }
      if (pathname.includes('\\') || pathname.includes('\0') || pathname.split('/').some(part => part === '..' || part === '.')) {
        return reply('Invalid request path', 400, method);
      }
      const catalogResponse = await libraryAPI(request, env);
      if (catalogResponse) return catalogResponse;
      if (pathname === '/admin/library' || pathname === '/admin/library/') return Response.redirect(new URL('/library-admin.html', request.url), 302);
      if (Object.hasOwn(OPTIONAL_APIS, pathname)) {
        if (method !== 'POST') return reply('Method not allowed', 405, method, { Allow: 'POST' });
        return reply(OPTIONAL_APIS[pathname], 503, method);
      }
      if (pathname === '/api/status' || pathname === '/api/health') {
        if (method !== 'GET' && method !== 'HEAD') return reply('Method not allowed', 405, method, { Allow: 'GET, HEAD' });
        return json(pathname === '/api/status' ? STATUS : { ok: true, service: 'duet-studio', runtime: 'cloudflare-worker', audioProcessing: 'browser' }, method);
      }
      const key = pathname === '/' ? '/index.html' : pathname;
      const asset = Object.hasOwn(assets, key) ? assets[key] : undefined;
      if (!asset) {
        if (env.ASSETS && !pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
        return reply('Not found', 404, method);
      }
      if (method !== 'GET' && method !== 'HEAD') return reply('Method not allowed', 405, method, { Allow: 'GET, HEAD' });
      const h = headers(asset.contentType, 'public, max-age=0, must-revalidate');
      h.set('ETag', asset.etag);
      if (request.headers.get('If-None-Match')?.split(',').some(tag => tag.trim() === asset.etag || tag.trim() === '*')) {
        return new Response(null, { status: 304, headers: h });
      }
      h.set('Content-Length', String(asset.byteLength));
      return new Response(method === 'HEAD' ? null : assetBody(asset), { status: 200, headers: h });
    },
  };
}

export default createWorker();
