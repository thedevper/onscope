// A tiny booking site for qa-web's dry run. It has two planted faults: the home page logo has no alt text, and a
// booking with no phone number is confirmed (AC1.3 says it must be refused).
import { createServer } from 'node:http';

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>body{font:16px sans-serif;margin:0 auto;max-width:40rem;padding:1rem}label{display:block;margin:.5rem 0}</style>
</head><body><nav><a href="/">Home</a> · <a href="/book">Book</a></nav>${body}</body></html>`;

const pages = {
  '/': page('Home', `<h1>Book a visit</h1><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="40" height="40">
<p>Open every weekday. <a href="/book">Book a slot</a></p>`),
  '/book': page('Book', `<h1>Book a slot</h1><form id="f">
<fieldset><legend>Open slots</legend>
<label><input type="radio" name="slot" value="mon-9" required> Monday 9:00</label>
<label><input type="radio" name="slot" value="tue-10"> Tuesday 10:00</label></fieldset>
<label>Name <input name="name" required></label>
<label>Phone <input name="phone" type="tel"></label>
<button>Book</button></form><p id="result" role="status"></p>
<script>
document.getElementById('f').addEventListener('submit', (e) => {
  e.preventDefault();
  document.getElementById('result').textContent = 'Booked. Your booking number is 1042.';
});
</script>`),
};

// For the signed-in dry run: /login?u=x signs in; /account needs it and the server's QA_GREETING, and shows a value
// that changes every load (masked by the requirements), a line the server places by its own clock (hidden by the requirements, #557)
// and the browser's date (fixed by the clock); /visit/42 is the
// one visit there is; /broken answers 500 while BROKEN is set; /bump and /count are data the bug tests share.
let count = 0;
const html = (res, status, body) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }); res.end(body); };
const more = {
  '/login': (req, res, url) => {
    if (!url.searchParams.get('u')) return html(res, 200, page('Sign in', '<h1>Sign in</h1><a href="/login?u=sam">Sign in as Sam</a>'));
    res.writeHead(302, { 'set-cookie': 'session=sam; Path=/; HttpOnly', location: '/account' });
    res.end();
  },
  '/account': (req, res) => {
    if (!/\bsession=sam\b/.test(req.headers.cookie ?? '')) { res.writeHead(302, { location: '/login' }); return res.end(); }
    if (!process.env.QA_GREETING) return html(res, 500, page('Error', '<h1>Server error</h1>'));
    html(res, 200, page('Account', `<h1>${process.env.QA_GREETING}, Sam</h1><p class="now">Loaded ${process.hrtime.bigint()}</p>
<div style="position:relative;height:60px"><hr class="now-line" style="position:absolute;margin:0;width:100%;top:${process.hrtime.bigint() % 60n}px"></div>
<p>Today is <span id="d"></span></p><script>document.getElementById('d').textContent = new Date().toString();</script>`));
  },
  '/visit/42': (req, res) => html(res, 200, page('Visit', '<h1>Visit 42</h1>')),
  '/broken': (req, res) => html(res, process.env.BROKEN ? 500 : 200, page('Maybe', '<h1>Works now</h1>')),
  '/bump': (req, res) => { count += 1; html(res, 200, String(count)); },
  '/count': (req, res) => html(res, 200, String(count)),
};

const port = Number(process.env.PORT || 4173);
createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (more[url.pathname]) return more[url.pathname](req, res, url);
  if (url.pathname.startsWith('/visit/')) return html(res, 500, page('Error', '<h1>No such visit</h1>'));
  const body = pages[url.pathname];
  res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
  res.end(body ?? page('Not found', '<h1>Not found</h1>'));
}).listen(port, '127.0.0.1', () => console.log(`sample booking site on http://127.0.0.1:${port}`));
