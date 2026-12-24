// #1322: what a remote's URL (as git resolves it: git remote get-url) says about GitHub, for worker.mjs --go: { repo } on
// github.com, { unknown: <host> } for a host with "github" in it that is not github.com (an ssh alias, an Enterprise
// server), an ssh host with no dot (an alias nobody can tell) or a github.com URL that names no owner/repo,
// {} for a local path or another host. Wider than githubRepo (inbox-watch.mjs), whose callers hand the result to gh for a watch and take null as "not watched".
export function githubRemote(url) {
  const u = String(url).trim();
  // A scheme's URL, or ssh's short form, where a colon comes before any slash; anything else is a local path.
  const m = /^[a-z][a-z\d+.-]*:\/\/(?:[^/]*@)?([^/:]*)(?::\d*)?\/(.*)$/i.exec(u) ?? (u.includes('://') ? null : /^(?:[^/:]*@)?([^/:]+):(.*)$/.exec(u));
  if (!m || /^file:/i.test(u)) return {};
  const host = m[1].toLowerCase();
  const ssh = !u.includes('://') || /^[^:]*ssh/i.test(u);
  if (!host.includes('github')) return ssh && !host.includes('.') ? { unknown: host } : {};
  const repo = /^(?:(?:www|ssh)\.)?github\.com$/.test(host) && /^\/*([\w.-]+\/[\w.-]+?)(?:\.git)?\/*$/.exec(m[2])?.[1];
  return repo ? { repo } : { unknown: host };
}
