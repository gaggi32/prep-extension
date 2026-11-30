// An invented course site for the tests. Its log says what was asked for.
import { createServer } from 'node:http';
import { crc32, deflateSync } from 'node:zlib';

export const PDF = '%PDF-1.4\n% an invented handout about bicycles\n%%EOF\n';

/** A grey picture. */
function png(side) {
  const part = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0);
  head.writeUInt32BE(side, 4);
  // 8 bits, grey.
  head[8] = 8;
  const rows = Buffer.alloc(side * (side + 1), 128);
  for (let y = 0; y < side; y++) rows[y * (side + 1)] = 0;
  const start = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([start, part('IHDR', head), part('IDAT', deflateSync(rows)), part('IEND', Buffer.alloc(0))]);
}

const COURSE = `<!doctype html><html lang="de"><meta charset="utf-8"><title>Velo &lt;img src=x onerror="window.hacked=1"&gt;</title>
<header>Invented School</header><nav><a href="/user/logout">Abmelden</a></nav>
<main>
  <h1>Das Velo</h1>
  <p id="intro">Ein Velo hat <b>zwei Räder</b>. <span id="late"></span></p>
  <table><tr><th>Teil</th><th>Anzahl</th></tr><tr><td>Rad</td><td>2</td></tr></table>
  <p><a href="javascript:window.hacked=1">do not run</a> &lt;script&gt;window.hacked=1&lt;/script&gt;</p>
  <h2>Woche 1</h2>
  <ul>
    <li><a href="/files/gears.pdf?sesskey=topsecret">Gänge</a></li>
    <li><a href="/files/gears.pdf">Gänge noch einmal</a></li>
    <li><a href="/files/expired.pdf">Abgelaufen</a></li>
    <li><a href="/files/moved.pdf">Anderswo</a></li>
    <li><a href="/files/delete.pdf">Löschen</a></li>
    <li><a href="/files/table.xlsx">Tabelle</a></li>
  </ul>
  <img src="/files/wheel.png" alt="Ein Rad">
  <img src="/files/icon.png" alt="Symbol" width="200" height="200">
</main>
<script>document.getElementById('late').textContent = 'Das steht erst später da.';</script></html>`;

export async function startSite() {
  const log = [];
  const foreign = [];
  const listen = (server, host) => new Promise((done) => server.listen(0, host, () => done(server.address().port)));
  // Another origin. Nothing may ask it for anything.
  const other = createServer((q, s) => {
    foreign.push(q.url);
    s.end();
  });
  const otherPort = await listen(other, '127.0.0.1');
  const site = createServer((q, s) => {
    const { pathname } = new URL(q.url, 'http://localhost');
    log.push(`${q.method} ${q.url}`);
    const signedIn = (q.headers.cookie ?? '').includes('session=ok');
    const send = (type, body) => s.writeHead(200, { 'content-type': type }).end(body);
    if (pathname === '/login') {
      s.setHeader('set-cookie', 'session=ok; HttpOnly; SameSite=Strict; Path=/');
      return send('text/html', '<!doctype html><title>Signed in</title><p>Welcome</p>');
    }
    if (pathname === '/favicon.ico') return s.writeHead(204).end();
    if (!signedIn) return s.writeHead(302, { location: '/login/index' }).end();
    if (pathname === '/course') return send('text/html; charset=utf-8', COURSE);
    if (pathname === '/files/gears.pdf') return send('application/pdf', PDF);
    // As many sites do: a sign-in page that says it is the file.
    if (pathname === '/files/expired.pdf') return send('application/pdf', '<!doctype html><form><input type="password"></form>');
    if (pathname === '/files/moved.pdf') return s.writeHead(302, { location: `http://127.0.0.1:${otherPort}/stolen.pdf` }).end();
    if (pathname === '/files/wheel.png') return send('image/png', png(80));
    // Small, whatever size it is shown at.
    if (pathname === '/files/icon.png') return send('image/png', png(1));
    return s.writeHead(404).end();
  });
  const port = await listen(site);
  return {
    base: `http://localhost:${port}`,
    log,
    foreign,
    close() {
      for (const server of [site, other]) {
        server.closeAllConnections();
        server.close();
      }
    },
  };
}
