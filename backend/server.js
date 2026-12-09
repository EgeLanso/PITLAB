'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

function loadEnv(file = path.join(__dirname, '.env')) {
  if (!fs.existsSync(file)) return;

  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
}

loadEnv();

const PORT = Number(process.env.PORT || 8787);
const API_KEY = process.env.GROQ_API_KEY || '';
const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const ORIGINS = (process.env.ALLOWED_ORIGINS || 'http://localhost:5500,http://127.0.0.1:5500,https://egelanso.github.io')
  .split(',')
  .map(value => value.trim().replace(/\/$/, ''))
  .filter(Boolean);

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 10;
const MAX_BODY_BYTES = 100_000;
const MAX_CONTINUATIONS = 2;
const COMPLETION_TOKENS = 1200;
const CONTINUATION_TOKENS = 800;
const buckets = new Map();

function send(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'"
  });
  res.end(JSON.stringify(data));
}

function rateLimited(ip) {
  const now = Date.now();
  let entry = buckets.get(ip);
  if (!entry || now - entry.start > WINDOW_MS) {
    entry = { start: now, count: 0 };
    buckets.set(ip, entry);
  }
  entry.count += 1;
  return entry.count > MAX_REQUESTS;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function validFuel(fuel) {
  if (!fuel || typeof fuel !== 'object') return false;

  const formationFuel = fuel.formationEnabled ? fuel.formationFuel : 0;
  const safetyLaps = Number.isInteger(fuel.safetyLaps) ? fuel.safetyLaps : 0;

  if (
    !isFiniteNumber(fuel.burn) || fuel.burn <= 0 ||
    !isFiniteNumber(fuel.tank) || fuel.tank <= 1 ||
    !Number.isInteger(fuel.baseLaps) || fuel.baseLaps < 1 ||
    !Number.isInteger(fuel.plannedLaps) || fuel.plannedLaps < 1 ||
    fuel.plannedLaps !== fuel.baseLaps + safetyLaps ||
    !Number.isInteger(fuel.mandatoryStops) || fuel.mandatoryStops < 0 ||
    !Number.isInteger(fuel.recommendedStops) || fuel.recommendedStops < 0 ||
    !isFiniteNumber(fuel.totalFuel) || fuel.totalFuel <= 0 || fuel.totalFuel > 1e7 ||
    !isFiniteNumber(formationFuel) || formationFuel < 0 ||
    !Array.isArray(fuel.stintDetails) ||
    fuel.stintDetails.length !== fuel.recommendedStops + 1
  ) return false;

  const expectedTotalFuel = fuel.plannedLaps * fuel.burn + formationFuel;
  if (Math.abs(fuel.totalFuel - expectedTotalFuel) > 0.02) return false;

  let expectedLap = 1;
  let formationFuelSeen = 0;

  for (const stint of fuel.stintDetails) {
    if (
      !stint ||
      !Number.isInteger(stint.number) ||
      !Number.isInteger(stint.startLap) ||
      !Number.isInteger(stint.endLap) ||
      !Number.isInteger(stint.laps) || stint.laps < 1 ||
      !isFiniteNumber(stint.loadedFuel) || stint.loadedFuel <= 0 || stint.loadedFuel > fuel.tank + 1e-6 ||
      !isFiniteNumber(stint.raceFuel) || stint.raceFuel < 0 ||
      !isFiniteNumber(stint.formationFuel) || stint.formationFuel < 0 ||
      !isFiniteNumber(stint.fuelAtPit) || stint.fuelAtPit < -1e-6 ||
      stint.startLap !== expectedLap ||
      stint.endLap !== stint.startLap + stint.laps - 1 ||
      stint.number < 1 ||
      Math.abs(stint.raceFuel - stint.laps * fuel.burn) > 0.02 ||
      Math.abs(stint.fuelAtPit - (stint.loadedFuel - stint.raceFuel - stint.formationFuel)) > 0.02
    ) return false;

    formationFuelSeen += stint.formationFuel;
    expectedLap = stint.endLap + 1;
  }

  return expectedLap === fuel.plannedLaps + 1 && Math.abs(formationFuelSeen - formationFuel) <= 0.02;
}

function formatLitres(value) {
  return `${Number(value).toLocaleString('tr-TR', { maximumFractionDigits: 2 })} L`;
}

function buildRaceEngineerPlan(fuel) {
  const stints = fuel.stintDetails;
  const lines = [];
  const first = stints[0];
  const last = stints[stints.length - 1];

  lines.push(`YARIŞ PLANI: ${fuel.plannedLaps} tur, ${fuel.recommendedStops} yakıt pit-stopu.`);
  lines.push(`BAŞLANGIÇ: ${formatLitres(first.loadedFuel)} yakıtla çık. İlk stint ${first.startLap}-${first.endLap}. turlar.`);

  if (fuel.formationEnabled && fuel.formationFuel > 0) {
    lines.push(`İlk yüklemeye formation lap için ${formatLitres(fuel.formationFuel)} dahildir.`);
  }

  for (let index = 0; index < stints.length - 1; index += 1) {
    const stint = stints[index];
    const nextStint = stints[index + 1];
    const nextStartFuel = Math.max(nextStint.loadedFuel, stint.fuelAtPit);
    const refuelAmount = Math.max(0, nextStartFuel - stint.fuelAtPit);
    const preparationLap = Math.max(stint.startLap, stint.endLap - 1);

    lines.push(`TUR ${preparationLap}: Pit'e hazırlan. Giriş çizgisini ve pit limiter'ı kaçırma.`);
    lines.push(`TUR ${stint.endLap} SONUNDA: Pit'e gir. ${formatLitres(refuelAmount)} yakıt ekle; pit çıkışında ${formatLitres(nextStartFuel)} hedefle. Sonraki stint ${nextStint.startLap}-${nextStint.endLap}. turlar.`);
  }

  lines.push(`SON STINT: Tur ${last.startLap}-${last.endLap}. ${formatLitres(last.loadedFuel)} yakıtla çık; teorik finiş rezervin ${formatLitres(last.fuelAtPit)}.`);

  if (fuel.mandatoryStops > 0) {
    lines.push(`Zorunlu pit şartı: ${fuel.mandatoryStops}. Bu şart hesaplanan ${fuel.recommendedStops} pit-stopunun içinde karşılanıyor; ayrıca eklenmiyor.`);
  }

  lines.push('Bu pit turları ve yakıt miktarları hesaplayıcının kesin planıdır. AI bunları değiştiremez.');
  return lines.join('\n');
}

function cleanPlainText(text) {
  return String(text || '')
    .replace(/^\s*(?:[-*_]\s*){3,}$/gm, '')
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/gm, '')
    .replace(/^\s*\|(.+)\|\s*$/gm, (_, row) => row.split('|').map(cell => cell.trim()).filter(Boolean).join(' '))
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SYSTEM_PROMPT = [
  'Sen PITLAB Race Engineer adlı sim yarış mühendisliği asistanısın. Her zaman Türkçe yanıt ver.',
  'Kullanıcıyla uzun rapor yazarı gibi değil, yarış telsizindeki mühendisi gibi konuş. Kısa, doğrudan, pratik ve sakin ol.',
  'Backend tarafından verilen PITLAB YARIŞ PLANI kesin ve deterministiktir. Tur aralıklarını, pit hazırlık turlarını, pit giriş turlarını, eklenecek yakıtı, depo hedefini ve finiş rezervini tekrar hesaplama, değiştirme veya başka bir sayıyla çelişme.',
  'Ortalama stint yakıtı gerçek stint yükü değildir. Zorunlu pit sayısı hesaplanan pit sayısına tekrar eklenmez.',
  'Senin görevin kesin pit planını yeniden anlatmak değil; kullanıcının ek sorusunu yanıtlamak ve gerekiyorsa 2 veya 3 kısa sürüş tavsiyesi vermektir.',
  'Kullanıcı araç veya pist belirtmişse adını kullan. Ancak kullanıcının vermediği telemetri, lastik durumu, hava, yarış kuralı, pit kaybı veya tur başına tasarruf miktarını uydurma.',
  'Lift-and-coast tavsiyesi verebilirsin: frenleme bölgesine yaklaşırken gazı biraz erken bırakıp aracı akıtmayı, yalnızca yakıt payı azaldığında ve sürüş güvenliğini bozmadan denemeyi öner. Bunun kaç litre kazandıracağını veya kesinlikle bir tur daha sağlayacağını söyleme. Gerçek kazancı telemetriyle ölçmesini belirt.',
  'Cevabın genellikle 40-80 kelime olsun. Kullanıcı özellikle daha ayrıntılı açıklama istemedikçe uzun analiz yazma. Sadece düz metin kullan.',
  'Markdown, başlık biçimlendirmesi, tablo, yatay çizgi, tireli ayırıcı, madde imi, numaralı liste, ASCII kutu, kalın yazı veya süsleme kullanma. Birkaç doğal cümle veya kısa satır yaz.',
  'Pit turu ve yakıt miktarlarını tekrar etmek zorunda değilsin; bunlar backend tarafından zaten kullanıcıya gösterilir. Kesin planın yerine yeni plan üretme.',
  'Yanıtı yarım bırakma. Kısa ve tamamlanmış bir sonuç cümlesiyle bitir.'
].join('\n');

async function groqCompletion(messages, maxCompletionTokens) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 75_000);
  const requestBody = {
    model: MODEL,
    messages,
    max_completion_tokens: maxCompletionTokens,
    temperature: 0.35
  };

  // GPT-OSS uses reasoning tokens from the completion budget. Keep reasoning low
  // and hidden so the short driver-facing answer has room to finish.
  if (MODEL.startsWith('openai/gpt-oss-')) {
    requestBody.reasoning_effort = 'low';
    requestBody.include_reasoning = false;
  }

  try {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = typeof data.error?.message === 'string' ? data.error.message : 'Groq provider request failed';
      const error = new Error(message.slice(0, 300));
      error.statusCode = response.status;
      throw error;
    }

    const choice = data.choices?.[0];
    const content = typeof choice?.message?.content === 'string' ? choice.message.content : '';
    if (!content.trim()) throw new Error('Groq boş yanıt döndürdü.');

    return { content, finishReason: choice.finish_reason || 'unknown' };
  } finally {
    clearTimeout(timeout);
  }
}

async function getCompleteAnswer(initialMessages) {
  const messages = [...initialMessages];
  const parts = [];
  let continuationCount = 0;
  let truncated = false;

  for (let attempt = 0; attempt <= MAX_CONTINUATIONS; attempt += 1) {
    let completion;
    try {
      completion = await groqCompletion(
        messages,
        attempt === 0 ? COMPLETION_TOKENS : CONTINUATION_TOKENS
      );
    } catch (error) {
      if (parts.length) {
        truncated = true;
        break;
      }
      throw error;
    }

    parts.push(completion.content.trim());
    if (completion.finishReason !== 'length') break;

    if (attempt === MAX_CONTINUATIONS) {
      truncated = true;
      break;
    }

    continuationCount += 1;
    messages.push({ role: 'assistant', content: completion.content });
    messages.push({
      role: 'user',
      content: 'Cevabın teknik çıktı sınırına ulaştı. Yalnızca kaldığın yerden devam et; önceki cümleleri tekrar etme. Kısa, düz Türkçe metin kullan ve düşünceni tamamlanmış tek bir sonuç cümlesiyle bitir.'
    });
  }

  return {
    answer: cleanPlainText(parts.join('\n')),
    truncated,
    continuationCount
  };
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  const normalizedOrigin = origin ? origin.replace(/\/$/, '') : '';

  if (normalizedOrigin && ORIGINS.includes(normalizedOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', normalizedOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  if (req.method === 'GET' && req.url === '/') {
    return send(res, 200, {
      ok: true,
      service: 'pitlab-api',
      health: '/health',
      strategy: 'POST /api/strategy'
    });
  }

  if (req.method === 'GET' && req.url === '/health') {
    return send(res, 200, { ok: true, service: 'pitlab-api' });
  }

  if (req.method !== 'POST' || req.url !== '/api/strategy') {
    return send(res, 404, { error: 'Not found' });
  }

  if (normalizedOrigin && !ORIGINS.includes(normalizedOrigin)) {
    return send(res, 403, { error: 'Origin not allowed' });
  }

  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
    .toString().split(',')[0].trim();
  if (rateLimited(ip)) return send(res, 429, { error: 'Rate limit exceeded. Try again in a minute.' });
  if (!API_KEY) return send(res, 503, { error: 'Backend is missing GROQ_API_KEY environment variable.' });

  try {
    const body = await readBody(req);
    if (!validFuel(body.fuel)) {
      return send(res, 400, { error: 'Valid calculated fuel plan with stint details is required.' });
    }

    const question = typeof body.question === 'string' ? body.question.trim().slice(0, 4000) : '';
    const engineerPlan = buildRaceEngineerPlan(body.fuel);
    const userPrompt = [
      'PITLAB HESAPLAYICISINDAN GELEN KESİN YARIŞ MÜHENDİSİ TALİMATLARI',
      engineerPlan,
      question ? `SÜRÜCÜNÜN ARAÇ, PİST VE EK İSTEĞİ\n${question}` : 'Sürücü ek bağlam vermedi.',
      'Görev: Yukarıdaki kesin pit planını değiştirme ve yeniden anlatma. Sürücünün ek sorusunu doğrudan yanıtla. Soru yoksa bu yarışa uygun 2-3 kısa sürüş/yakıt yönetimi tavsiyesi ver. Yanıt 40-80 kelime civarında, yalnızca düz metin olsun. Yatay çizgi, tablo, Markdown, tireli veya numaralı liste kullanma. Kesin yakıt tasarrufu ya da fazladan tur garantisi uydurma.'
    ].join('\n\n');

    const completion = await getCompleteAnswer([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userPrompt }
    ]);

    const answer = completion.answer
      ? `${engineerPlan}\n\nSÜRÜŞ NOTU\n${completion.answer}`
      : engineerPlan;

    return send(res, 200, {
      answer,
      truncated: completion.truncated,
      continuations: completion.continuationCount,
      model: MODEL
    });
  } catch (error) {
    const message = error.name === 'AbortError'
      ? 'Groq isteği zaman aşımına uğradı. Lütfen tekrar dene.'
      : error.message || 'Unexpected backend error';
    return send(res, error.statusCode ? 502 : 400, { error: message.slice(0, 300) });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  process.stdout.write(`PITLAB API listening on ${PORT}\n`);
});
