// The provider API key: read from the environment, else from the macOS Keychain by a fixed service name, never from a
// file. It is held in memory only; scrub() takes it out of any text before that text is printed or written.
import { spawnSync } from 'node:child_process';

// Each adapter names its environment variable and Keychain service.
export function readKey({ env, service }) {
  const fromEnv = process.env[env];
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  if (process.platform !== 'darwin' && !process.env.MEDIA_KEYCHAIN_ANY_OS) return null;
  // -w prints only the secret, to our pipe; stderr (which names the item when missing) is read, never passed on.
  const r = spawnSync('security', ['find-generic-password', '-s', service, '-w'], { encoding: 'utf8' });
  if (r.status !== 0 || !r.stdout.trim()) return null;
  return r.stdout.trim();
}

export const missingKey = ({ env, service }) =>
  `no API key: set ${env} in the environment, or store it in the macOS Keychain with: security add-generic-password -s ${service} -a media -w (it prompts for the key, so it never sits in shell history)`;

// Every place the key could show (as is, and URL-encoded) becomes [key].
export function scrubber(key) {
  if (!key) return (s) => s;
  const forms = [...new Set([key, encodeURIComponent(key)])].filter((f) => f.length >= 4);
  return (s) => forms.reduce((t, f) => t.split(f).join('[key]'), String(s));
}
