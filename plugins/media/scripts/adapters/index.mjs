// The providers gen.mjs can call. Every adapter has the same shape, so a new provider (ElevenLabs, Higgsfield) is one
// more file and one more line here:
//   name, key: { env, service }, keyHeader, base() -> origin and path prefix
//   normalize({ kind, prompt, model?, params? }) -> the whole job, or throws when it cannot be priced
//   estimate(job) -> USD
//   submit(job, ctx) and poll(job, ctx) -> { state: 'running', providerId } | { state: 'ready', output, actualUsd? }
//                                        | { state: 'failed', error }; output is { data: Buffer, mime } or { uri, mime }
//   download(job, ctx) -> Buffer, for an output given as a uri
//   ext(mime) -> file extension
// ctx is { call, base }: call({ path | url, method, body, headers, binary }) sends with the key in the adapter's header.
import gemini from './gemini.mjs';

export const ADAPTERS = { gemini };
