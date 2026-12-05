// Google Gemini API (API key, generativelanguage.googleapis.com), through its Interactions API. Model ids, request
// shapes and prices as read on 2026-12-05 from aistudio.google.com/docs (image-generation, omni, pricing); the README
// lists the sources. A price change is one edit to PRICES below.
import { checkBase } from '../lib/http.mjs';

const API_REVISION = '2026-05-20';
// USD. Image: per image by size (billed as output tokens at $30 per 1M). Video: per second by resolution ($12 per 1M
// output tokens; audio is native and not billed apart).
export const PRICES = {
  'gemini-nano-banana-2.1': { kind: 'image', perImage: { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 }, perMTok: 30 },
  'gemini-omni-1.2-flash': { kind: 'video', perSecond: { '360p': 0.023, '720p': 0.07, '1080p': 0.104, '4k': 0.209 }, perMTok: 12 },
};
const DEFAULT_MODEL = { image: 'gemini-nano-banana-2.1', video: 'gemini-omni-1.2-flash' };
const IMAGE_RATIOS = ['1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9'];
const VIDEO_RATIOS = ['16:9', '9:16'];
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'video/mp4': 'mp4' };

const oneOf = (v, list, what) => {
  if (!list.includes(v)) throw new Error(`${what} must be one of ${list.join(', ')}; got ${JSON.stringify(v)}`);
  return v;
};

export default {
  name: 'gemini',
  key: { env: 'GEMINI_API_KEY', service: 'onscope-media-gemini' },
  keyHeader: 'x-goog-api-key',
  base: () => checkBase(process.env.MEDIA_GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com'),

  // A job as asked ({ kind, prompt, model?, params? }) made whole and checked; throws on anything it cannot price.
  normalize({ kind, prompt, model, params = {} }) {
    oneOf(kind, ['image', 'video'], 'kind');
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000) throw new Error('prompt must be 1 to 8000 characters');
    model ??= DEFAULT_MODEL[kind];
    const price = PRICES[model];
    if (!price || price.kind !== kind) throw new Error(`no price for ${kind} model ${model}: known ${Object.keys(PRICES).filter((m) => PRICES[m].kind === kind).join(', ')}`);
    if (kind === 'image') {
      return {
        kind, model, prompt,
        params: {
          aspectRatio: oneOf(params.aspectRatio ?? '1:1', IMAGE_RATIOS, 'aspectRatio'),
          imageSize: oneOf(params.imageSize ?? '1K', Object.keys(price.perImage), 'imageSize'),
          mimeType: oneOf(params.mimeType ?? 'image/png', ['image/png', 'image/jpeg', 'image/webp'], 'mimeType'),
        },
      };
    }
    const seconds = Number(params.durationSeconds ?? 5);
    if (!Number.isInteger(seconds) || seconds < 3 || seconds > 15) throw new Error('durationSeconds must be a whole number from 3 to 15');
    return {
      kind, model, prompt,
      params: {
        aspectRatio: oneOf(params.aspectRatio ?? '16:9', VIDEO_RATIOS, 'aspectRatio'),
        resolution: oneOf(params.resolution ?? '720p', Object.keys(price.perSecond), 'resolution'),
        durationSeconds: seconds,
      },
    };
  },

  estimate({ kind, model, params }) {
    const p = PRICES[model];
    return kind === 'image' ? p.perImage[params.imageSize] : p.perSecond[params.resolution] * params.durationSeconds;
  },

  // Sends the job. Image: answered at once ({ state: 'ready', output }). Video: run in the background and polled
  // ({ state: 'running', providerId }), unless it came back finished.
  async submit(job, { call }) {
    const body = job.kind === 'image'
      ? { model: job.model, input: [{ type: 'text', text: job.prompt }], response_format: { type: 'image', mime_type: job.params.mimeType, aspect_ratio: job.params.aspectRatio, image_size: job.params.imageSize } }
      : { model: job.model, input: job.prompt, response_format: { type: 'video', aspect_ratio: job.params.aspectRatio, resolution: job.params.resolution, duration: `${job.params.durationSeconds}s` }, background: true, store: true };
    const res = await call({ path: '/v1beta/interactions', method: 'POST', body, headers: { 'api-revision': API_REVISION } });
    return this.read(job, res);
  },

  async poll(job, { call }) {
    if (!/^[\w-]{1,200}$/.test(job.providerId ?? '')) throw new Error(`job ${job.id} has no provider id to poll`);
    return this.read(job, await call({ path: `/v1beta/interactions/${job.providerId}`, headers: { 'api-revision': API_REVISION } }));
  },

  // An interaction as the API returns it -> what the job is now.
  read(job, res) {
    const status = res?.status;
    if (status === 'failed' || status === 'cancelled') return { state: 'failed', providerId: res.id, error: JSON.stringify(res.error ?? status).slice(0, 400) };
    const blocks = (res?.steps ?? []).filter((s) => s?.type === 'model_output').flatMap((s) => s.content ?? []);
    const out = blocks.filter((b) => b?.type === job.kind).at(-1);
    if (!out) {
      if (status && status !== 'completed') return { state: 'running', providerId: res.id };
      return { state: 'failed', providerId: res?.id, error: `the reply holds no ${job.kind}` };
    }
    const mime = out.mime_type ?? (job.kind === 'image' ? job.params.mimeType : 'video/mp4');
    const tokens = Number(res.usage?.total_output_tokens);
    const actualUsd = Number.isFinite(tokens) && tokens > 0 ? (tokens * PRICES[job.model].perMTok) / 1e6 : undefined;
    const output = out.data ? { data: Buffer.from(out.data, 'base64'), mime } : out.uri ? { uri: out.uri, mime } : null;
    if (!output) return { state: 'failed', providerId: res.id, error: `the ${job.kind} block holds neither data nor uri` };
    return { state: 'ready', providerId: res.id, output, actualUsd };
  },

  // A URI-delivered output: a Files API file is read through its :download form.
  async download(job, { call, base }) {
    const u = new URL(job.uri, base);
    const m = /^\/v1beta\/files\/([\w-]+)$/.exec(u.pathname);
    const url = m ? `${u.origin}/v1beta/files/${m[1]}:download?alt=media` : u.href;
    return call({ url, binary: true });
  },

  ext: (mime) => EXT[mime] ?? 'bin',
};
