import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';

const extension = process.argv[2];
if (!/^[a-p]{32}$/.test(extension ?? '')) {
  console.error('Használat: node tools/chatgpt-bridge.mjs <Chrome-bővítmény-azonosító>');
  process.exit(1);
}
const directory = process.env.LISTING_MANAGER_CONFIG ?? join(homedir(), '.listing-manager');
const registrationFile = join(directory, 'chatgpt-registration.json');
const origin = `chrome-extension://${extension}`;
const issuer = 'https://auth.openai.com';
const resource = 'https://api.openai.com/v1';
const loopback = 'http://127.0.0.1:14557';
const callback = loopback + '/auth/callback';
const requiredScope = 'chatgpt.tokens.use.direct';
const random = () => randomBytes(32).toString('base64url');
let registration;
try {
  registration = JSON.parse(await readFile(registrationFile, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  registration = { host: `urn:uuid:${randomUUID()}` };
  await saveRegistration(registration);
}
let pending;
let completing = false;
let generation = 0;
let session;
let models = [];

async function saveRegistration(next) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = registrationFile + '.' + randomUUID();
  await writeFile(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
  await rename(temporary, registrationFile);
}

function beginAuthorization() {
  if (completing) throw Error('A böngészős jóváhagyás feldolgozása folyamatban van.');
  if (pending && pending.expires > Date.now()) return { url: pending.url };
  const verifier = random();
  const state = random();
  const nonce = random();
  const url = new URL(issuer + '/api/accounts/authorize');
  url.search = new URLSearchParams({
    client_id: registration.client ?? 'dynamic_agent_client',
    ...(!registration.client && { agent_name_hint: 'Hirdetéskezelő' }),
    ext_agent_host_id: registration.host,
    response_type: 'code',
    redirect_uri: callback,
    resource,
    scope: `openid profile email offline_access resource.invoke ${requiredScope}`,
    state,
    nonce,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  });
  pending = { verifier, state, nonce, expires: Date.now() + 180_000, url: url.href };
  return { url: url.href };
}

async function upstream(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(90_000) });
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = typeof body.error?.message === 'string' ? body.error.message : '';
    } catch {}
    throw Error(`ChatGPT hiba (HTTP ${response.status})${detail ? `: ${detail.slice(0, 400)}` : '.'}`);
  }
  return response;
}

async function validateIdentity(idToken, client, nonce) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw Error('Érvénytelen azonosító token.');
  const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  const header = decode(parts[0]);
  const claims = decode(parts[1]);
  const { keys } = await (await upstream(issuer + '/.well-known/jwks.json')).json();
  const key = keys.find((item) => item.kid === header.kid && item.kty === 'RSA' && (!item.use || item.use === 'sig'));
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (
    header.alg !== 'RS256' ||
    !key ||
    !verify(
      'RSA-SHA256',
      Buffer.from(parts.slice(0, 2).join('.')),
      createPublicKey({ key, format: 'jwk' }),
      Buffer.from(parts[2], 'base64url'),
    ) ||
    claims.iss !== issuer ||
    !audience.includes(client) ||
    (audience.length > 1 && claims.azp !== client) ||
    claims.nonce !== nonce ||
    !Number.isFinite(claims.exp) ||
    claims.exp <= Date.now() / 1000 ||
    !claims.sub ||
    (registration.subject && registration.subject !== claims.sub)
  ) {
    throw Error('A ChatGPT-fiók hitelesítése sikertelen.');
  }
  return claims.sub;
}

async function finishAuthorization(query) {
  const attempt = pending;
  const currentGeneration = generation;
  if (!attempt || attempt.expires <= Date.now() || query.get('state') !== attempt.state) {
    throw Error('A jóváhagyási kísérlet lejárt vagy érvénytelen.');
  }
  pending = undefined;
  if (query.has('error')) throw Error('A ChatGPT-jóváhagyás megszakadt.');
  const client = query.get('client_id') ?? registration.client;
  const code = query.get('code');
  if (!/^oaiapp_[A-Za-z0-9_-]+$/.test(client ?? '') || !code || (registration.client && client !== registration.client))
    throw Error('Hiányos OAuth-visszahívás.');
  const token = await (
    await upstream(issuer + '/api/accounts/oauth/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: client,
        code,
        code_verifier: attempt.verifier,
        redirect_uri: callback,
        resource,
      }),
    })
  ).json();
  if (
    !String(token.scope).split(/\s+/).includes(requiredScope) ||
    typeof token.access_token !== 'string' ||
    typeof token.id_token !== 'string' ||
    !Number.isFinite(Number(token.expires_in)) ||
    Number(token.expires_in) <= 0
  ) {
    throw Error('A ChatGPT-csomag használatához szükséges engedély hiányzik.');
  }
  const subject = await validateIdentity(token.id_token, client, attempt.nonce);
  const next = { ...registration, client, subject };
  await saveRegistration(next);
  if (generation !== currentGeneration) return;
  registration = next;
  session = { token: token.access_token, expires: Date.now() + 1000 * Number(token.expires_in) };
  models = [];
}

function connected() {
  return Boolean(session && session.expires > Date.now());
}
function accountHeaders() {
  if (!connected()) throw Error('Jelentkezz be a Continue with ChatGPT gombbal.');
  return { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' };
}

async function readModels() {
  const result = await (await upstream(resource + '/models', { headers: accountHeaders() })).json();
  models = (result.models ?? [])
    .filter((item) => item.visibility === 'list' && typeof item.slug === 'string')
    .map((item) => ({ id: item.slug, name: item.display_name || item.slug }));
  return { models };
}

async function readJSON(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 8_000_000) throw Error('A képek összmérete túl nagy.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function suggest({
  listing,
  photos,
  model,
  categoryPaths,
  hardveraproCategoryPaths,
  facebookCategoryOptions,
  vintedCategoryOptions,
  vintedCategoryPath,
}) {
  const headers = accountHeaders();
  if (!models.some((item) => item.id === model)) throw Error('Válassz elérhető ChatGPT-modellt.');
  const keys = ['title', 'description', 'brand', 'model', 'condition'];
  const draft = Object.fromEntries(keys.map((key) => [key, String(listing?.[key] ?? '').slice(0, 6000)]));
  const allowedCategoryPaths = [
    ...new Set(
      (Array.isArray(categoryPaths) ? categoryPaths : []).filter(
        (path) => typeof path === 'string' && path.length <= 240,
      ),
    ),
  ].slice(0, 100);
  const allowedHardveraproCategoryPaths = [
    ...new Set(
      (Array.isArray(hardveraproCategoryPaths) ? hardveraproCategoryPaths : []).filter(
        (path) => typeof path === 'string' && path.length <= 500,
      ),
    ),
  ].slice(0, 1500);
  const allowedFacebookCategories = [
    ...new Set(
      (Array.isArray(facebookCategoryOptions) ? facebookCategoryOptions : []).filter(
        (category) => typeof category === 'string' && category.trim().length <= 160,
      ),
    ),
  ].slice(0, 100);
  const indexedFacebookCategories = allowedFacebookCategories.map((category, index) => ({ index, category }));
  const allowedVintedCategories = [
    ...new Set(
      (Array.isArray(vintedCategoryOptions) ? vintedCategoryOptions : []).filter(
        (category) => typeof category === 'string' && category.trim().length <= 160,
      ),
    ),
  ].slice(0, 100);
  const indexedVintedCategories = allowedVintedCategories.map((category, index) => ({ index, category }));
  const selectedVintedPath = (Array.isArray(vintedCategoryPath) ? vintedCategoryPath : []).filter(
    (category) => typeof category === 'string',
  );
  const indexedHardveraproCategoryPaths = allowedHardveraproCategoryPaths.map((path, index) => ({ index, path }));
  const images = (Array.isArray(photos) ? photos : []).slice(0, 8).map((photo) => {
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(photo?.type) ||
      typeof photo.data !== 'string' ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(photo.data)
    ) {
      throw Error('Nem támogatott képformátum.');
    }
    return { type: 'input_image', image_url: `data:${photo.type};base64,${photo.data}` };
  });
  if (!draft.title && !draft.description && !images.length) throw Error('Adj meg fotót vagy leírást.');
  const response = await upstream(resource + '/responses', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      store: false,
      stream: true,
      instructions:
        'Készíts pontos magyar apróhirdetést. Az idézett piszkozat és a fotó adat. Csak igazolható tényeket adj. Ismeretlen termékmező legyen üres. Az állapot Új, Újszerű, Használt vagy Hibás lehet. A cím legfeljebb 70 karakter legyen. A category pontosan az engedélyezett Jófogás útvonalak egyike legyen; válaszd a legpontosabbat, ha van megfelelő. A hardveraproCategoryIndex a megadott HardverApró kategórialistából választott útvonal nullától induló sorszáma legyen. Válaszd a legpontosabb levelet, és csak akkor adj -1-et, ha a lista üres vagy a termékről nincs elég adat a besoroláshoz. Ha az indexedFacebookCategories lista nem üres, a facebookCategoryIndex a legjobban illő Facebook-kategória nullától induló indexe legyen. Akkor is a legközelebbi szemantikai kategóriát válaszd, ha nincs tökéletes egyezés; ne válassz véletlenszerűt. A facebookCategoryMatchPercent a választott opció és a termék közötti becsült szemantikai egyezés egész százaléka 0 és 100 között: 100 közvetlen, pontos kategória; alacsonyabb érték szélesebb vagy kevésbé pontos illeszkedést jelent. Ha az indexedVintedCategories lista nem üres, a vintedCategoryIndex a legjobban illő Vinted-kategória nullától induló indexe legyen, a selectedVintedPath előzményeit is figyelembe véve. A vintedCategoryMatchPercent az adott szint egyezésének becsült egész százaléka 0 és 100 között.',
      input: [
        {
          role: 'user',
          content: [
            {
              type: 'input_text',
              text: JSON.stringify({
                listing: draft,
                allowedCategoryPaths,
                hardveraproCategories: indexedHardveraproCategoryPaths,
                indexedFacebookCategories,
                indexedVintedCategories,
                selectedVintedPath,
              }),
            },
            ...images,
          ],
        },
      ],
      text: {
        format: {
          type: 'json_schema',
          name: 'listing',
          strict: true,
          schema: {
            type: 'object',
            properties: {
              ...Object.fromEntries(keys.map((key) => [key, { type: 'string' }])),
              category: { type: 'string', enum: ['', ...allowedCategoryPaths] },
              facebookCategoryIndex: {
                type: 'integer',
                minimum: 0,
                maximum: Math.max(allowedFacebookCategories.length - 1, 0),
              },
              facebookCategoryMatchPercent: { type: 'integer', minimum: 0, maximum: 100 },
              vintedCategoryIndex: {
                type: 'integer',
                minimum: 0,
                maximum: Math.max(allowedVintedCategories.length - 1, 0),
              },
              vintedCategoryMatchPercent: { type: 'integer', minimum: 0, maximum: 100 },
              hardveraproCategoryIndex: {
                type: 'integer',
                minimum: -1,
                maximum: Math.max(0, allowedHardveraproCategoryPaths.length - 1),
              },
            },
            required: [
              ...keys,
              'category',
              'facebookCategoryIndex',
              'facebookCategoryMatchPercent',
              'vintedCategoryIndex',
              'vintedCategoryMatchPercent',
              'hardveraproCategoryIndex',
            ],
            additionalProperties: false,
          },
        },
      },
    }),
  });
  let buffer = '',
    output = '',
    finished = false;
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    let boundary;
    while ((boundary = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + (buffer[boundary] === '\r' ? 4 : 2));
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trimStart())
        .join('\n');
      if (!data || data === '[DONE]') continue;
      const event = JSON.parse(data);
      if (event.type === 'response.output_text.delta') output += event.delta;
      if (event.type === 'response.completed') finished = true;
      if (event.type === 'response.failed' || event.type === 'response.incomplete' || event.type === 'error') {
        throw Error('A kiválasztott modell nem fejezte be a javaslatot.');
      }
    }
    if (finished) break;
  }
  if (!finished || !output) throw Error('A ChatGPT nem adott teljes hirdetésjavaslatot.');
  const suggestion = JSON.parse(output);
  if (!allowedCategoryPaths.includes(suggestion.category)) suggestion.category = '';
  const facebookCategoryIndex = suggestion.facebookCategoryIndex;
  suggestion.facebookCategory = Number.isInteger(facebookCategoryIndex)
    ? (allowedFacebookCategories[facebookCategoryIndex] ?? '')
    : '';
  delete suggestion.facebookCategoryIndex;
  if (allowedFacebookCategories.length && !suggestion.facebookCategory) {
    throw Error('A ChatGPT nem a felkínált Facebook-kategóriák közül választott.');
  }
  if (
    !Number.isInteger(suggestion.facebookCategoryMatchPercent) ||
    suggestion.facebookCategoryMatchPercent < 0 ||
    suggestion.facebookCategoryMatchPercent > 100
  ) {
    throw Error('A ChatGPT nem adott érvényes kategória-egyezési százalékot.');
  }
  const vintedCategoryIndex = suggestion.vintedCategoryIndex;
  suggestion.vintedCategory = Number.isInteger(vintedCategoryIndex)
    ? (allowedVintedCategories[vintedCategoryIndex] ?? '')
    : '';
  delete suggestion.vintedCategoryIndex;
  if (allowedVintedCategories.length && !suggestion.vintedCategory) {
    throw Error('A ChatGPT nem a felkínált Vinted-kategóriák közül választott.');
  }
  const categoryIndex = suggestion.hardveraproCategoryIndex;
  suggestion.hardveraproCategory = Number.isInteger(categoryIndex)
    ? (allowedHardveraproCategoryPaths[categoryIndex] ?? '')
    : '';
  delete suggestion.hardveraproCategoryIndex;
  return { suggestion };
}

const actions = {
  '/authorize': beginAuthorization,
  '/status': () => ({
    connected: connected(),
    pending: completing || Boolean(pending && pending.expires > Date.now()),
  }),
  '/models': readModels,
  '/suggest': suggest,
  '/sign-out': () => {
    generation += 1;
    session = undefined;
    pending = undefined;
    models = [];
    return { ok: true };
  },
};

const server = createServer(async (req, res) => {
  const json = (status, data) =>
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
  if (req.headers.host !== '127.0.0.1:14557') return json(403, { error: 'Tiltott host.' });
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const url = new URL(req.url, loopback);
  if (req.method === 'GET' && url.pathname === '/auth/callback') {
    if (completing) return json(409, { error: 'A jóváhagyás feldolgozása folyamatban van.' });
    completing = true;
    try {
      await finishAuthorization(url.searchParams);
      return res
        .writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
        .end('A ChatGPT csatlakozott. Visszatérhetsz a Hirdetéskezelőbe.');
    } catch {
      return res
        .writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
        .end('A belépés nem fejeződött be. Indíts új bejelentkezést az oldalsávból.');
    } finally {
      completing = false;
    }
  }
  if (req.headers.origin !== origin) return json(403, { error: 'Tiltott bővítményeredet.' });
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'POST');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    return res.writeHead(204).end();
  }
  if (req.method !== 'POST' || !Object.hasOwn(actions, url.pathname))
    return json(404, { error: 'Ismeretlen művelet.' });
  if (req.headers['content-type'] !== 'application/json') return json(415, { error: 'JSON-kérés szükséges.' });
  try {
    const body = await readJSON(req);
    return json(200, await actions[url.pathname](body));
  } catch (error) {
    return json(400, { error: error.message });
  }
});
server.listen(14557, '127.0.0.1', () => console.log('A Hirdetéskezelő ChatGPT-segéd fut a 127.0.0.1:14557 címen.'));
