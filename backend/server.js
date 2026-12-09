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
const COMPLETION_TOKENS = 2600;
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
  ) {
    return false;
  }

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
      Math.abs(stint.raceFuel - stint.laps * fuel.burn) > 0.02 ||
      Math.abs(stint.fuelAtPit - (stint.loadedFuel - stint.raceFuel - stint.formationFuel)) > 0.02
    ) {
      return false;
    }

    formationFuelSeen += stint.formationFuel;
    expectedLap = stint.endLap + 1;
  }

  return expectedLap === fuel.plannedLaps + 1 && Math.abs(formationFuelSeen - formationFuel) <= 0.02;
}

function formatLitres(value) {
  return `${Number(value).toLocaleString('tr-TR', { maximumFractionDigits: 2 })} litre`;
}

function buildCalculatedPlan(fuel) {
  const stints = fuel.stintDetails;
  const safetyLaps = fuel.safetyLaps || 0;
  const formationFuel = fuel.formationEnabled ? fuel.formationFuel : 0;
  const lines = [
    'PITLAB HESAPLAYICISININ KESİN SONUÇLARI',
    `Yarış modu: ${fuel.mode === 'time' ? 'Zaman bazlı' : 'Tur bazlı'}.`,
    `Temel yarış turu: ${fuel.baseLaps}. Güvenlik turu: ${safetyLaps}. Hesaplanan toplam tur: ${fuel.plannedLaps}.`,
    `Tur başına yakıt tüketimi: ${formatLitres(fuel.burn)}. Maksimum depo kapasitesi: ${formatLitres(fuel.tank)}.`,
    `Yarış boyunca hesaplanan yakıt tüketimi: ${formatLitres(fuel.totalFuel)}. Bu değere formation lap yakıtı ${formatLitres(formationFuel)} olarak dahildir.`,
    `Yakıt planının gerektirdiği toplam pit-stop: ${fuel.recommendedStops}. Kullanıcının girdiği zorunlu minimum pit-stop: ${fuel.mandatoryStops}. Hesaplanan toplam pit sayısı zorunlu minimumu zaten kapsar; bu iki sayı birbirine eklenmez.`,
    `Stint başına ortalama yakıt: ${formatLitres(fuel.avgStint)}. Bu yalnızca matematiksel ortalamadır; gerçek stint yükü veya pitte eklenecek yakıt miktarı değildir.`,
    'HESAPLANAN GERÇEK STINT DAĞILIMI'
  ];

  stints.forEach((stint, index) => {
    const previous = index > 0 ? stints[index - 1] : null;
    const startFuel = previous ? Math.max(stint.loadedFuel, previous.fuelAtPit) : stint.loadedFuel;
    const refuelAmount = previous ? Math.max(0, startFuel - previous.fuelAtPit) : startFuel;
    const endFuel = stint.fuelAtPit;

    lines.push(
      `Stint ${stint.number}: Tur ${stint.startLap} ile ${stint.endLap} arası, toplam ${stint.laps} tur. Başlangıç yakıtı ${formatLitres(startFuel)}. Bu stintte yarış için tüketilecek yakıt ${formatLitres(stint.raceFuel)}. Stint sonunda depoda kalacak yakıt ${formatLitres(endFuel)}.`
    );

    if (previous) {
      lines.push(`Bu stint öncesindeki pitte eklenecek yakıt ${formatLitres(refuelAmount)}. Pit çıkışında hedeflenen yakıt ${formatLitres(startFuel)}.`);
    } else {
      lines.push(`Yarış başlangıcında yüklenecek yakıt ${formatLitres(refuelAmount)}.`);
    }
  });

  lines.push(
    'Önemli hesaplama kuralı: Stintler eşit bölünmek zorunda değildir. Depo sınırı ve 1 litrelik finiş rezervi esas alınır. Ortalama stint yakıtı, stint yüklemesi yerine kullanılamaz.',
    'Planın rakamları PITLAB hesaplayıcısının deterministik hesaplamasından gelir. Yapay zekâ bu değerleri yeniden hesaplamamalı, değiştirmemeli veya kendi tahminiyle çelişen yeni bir plan üretmemelidir.'
  );

  return lines.join('\n');
}

function cleanPlainText(text) {
  return String(text || '')
    .replace(/^\s*(?:[-*_]\s*){3,}$/gm, '')
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/gm, '')
    .replace(/^\s*\|(.+)\|\s*$/gm, (_, row) => row.split('|').map(cell => cell.trim()).filter(Boolean).join('  '))
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const SYSTEM_PROMPT = [
  'Sen PITLAB adlı motorsport yarış stratejisi asistanısın. Her zaman Türkçe yanıt ver.',
  'Rolün, kullanıcının verdiği sim yarış verilerini anlayan dikkatli ve deneyimli bir yarış mühendisi gibi yardımcı olmaktır. Samimi, anlaşılır, net ve teknik olarak doğru konuş.',
  'En önemli kural: Kullanıcı mesajında ve hesaplayıcı planında verilen sayısal veriler gerçektir. PITLAB hesaplayıcısının kesin stint dağılımını, tur aralıklarını, depo kapasitesini, tur başına tüketimi, pitte eklenecek yakıtı ve finiş rezervini değiştirme. Bunları yeniden hesaplayıp farklı sonuç üretme.',
  'Stint başına ortalama yakıt sadece aritmetik ortalamadır. Bunu bir stintte yüklenecek yakıt veya pitte eklenecek yakıt gibi sunma. Her stintin gerçek yüklemesini ve pitte eklenecek miktarı ayrı değerlendir.',
  'Zorunlu pit-stop sayısı ile yakıt nedeniyle hesaplanan pit-stop sayısını birbirine ekleme. Hesaplayıcının verdiği toplam pit sayısı zorunlu minimumu zaten karşılıyorsa fazladan pit önermiş gibi konuşma.',
  'Verilmeyen araç sınıfı, pist, oyun, seri kuralı, yakıt limiti, lastik ömrü, hava durumu, safety car olasılığı veya pit lane süresi hakkında kesin bilgi uydurma. Varsayım yaparsan bunu açıkça varsayım olarak belirt.',
  'Hesaplanmış planı önce kabul et. Ardından planın mantığını, pit zamanlamasını, yakıt rezervini, riskleri ve kullanıcının sorusuna doğrudan yanıtı açıkla. Kullanıcı farklı bir senaryo istemedikçe alternatif stint planı üretme.',
  'Yazım biçimi çok önemlidir: Sadece düz metin kullan. Markdown kullanma. Yatay ayraç, uzun çizgi, tireli ayırıcı, tablo, ASCII kutu veya süs çizgisi kullanma. Satırları --- veya *** gibi ayraçlarla bölme. Başlık gerekiyorsa kısa bir başlığı tek satıra yaz ve altına normal paragrafla devam et. Madde işareti veya tablo yerine doğal cümleler ve kısa paragraf kullan.',
  'Yanıtı yarıda bırakma. Sorunun tüm kısımlarını tamamla, gerekli riskleri açıkla ve bitmiş bir sonuç cümlesiyle kapat. Aynı bilgiyi gereksiz yere tekrar etme. Genellikle 250 ila 500 kelime arasında kal; konu daha fazla açıklama gerektiriyorsa tamamlamak için gerektiği kadar yaz.',
  'PITLAB hesaplayıcısındaki değerlerin teorik olduğunu belirt. Gerçek yarışta tüketim değişebileceği için kullanıcıya kendi telemetrisini ve seri/oyun kurallarını kontrol etmesini hatırlat.'
].join('\n');

async function groqCompletion(messages, maxCompletionTokens) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 75_000);

  try {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: MODEL,
        messages,
        max_completion_tokens: maxCompletionTokens,
        temperature: 0.35
      }),
      signal: controller.signal
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = typeof data.error?.message === 'string'
        ? data.error.message
        : 'Groq provider request failed';
      const error = new Error(message.slice(0, 300));
      error.statusCode = response.status;
      throw error;
    }

    const choice = data.choices?.[0];
    const content = typeof choice?.message?.content === 'string' ? choice.message.content : '';
    if (!content.trim()) throw new Error('Groq boş yanıt döndürdü.');

    return {
      content,
      finishReason: choice.finish_reason || 'unknown'
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function getCompleteAnswer(initialMessages) {
  const messages = [...initialMessages];
  const parts = [];
  let continuationCount = 0;
  let finalLimitReached = false;

  for (let attempt = 0; attempt <= MAX_CONTINUATIONS; attempt += 1) {
    let completion;

    try {
      completion = await groqCompletion(
        messages,
        attempt === 0 ? COMPLETION_TOKENS : 1800
      );
    } catch (error) {
      if (parts.length > 0) {
        finalLimitReached = true;
        break;
      }
      throw error;
    }

    parts.push(completion.content.trim());

    if (completion.finishReason !== 'length') break;

    if (attempt === MAX_CONTINUATIONS) {
      finalLimitReached = true;
      break;
    }

    continuationCount += 1;
    messages.push({ role: 'assistant', content: completion.content });
    messages.push({
      role: 'user',
      content: 'Yanıtın çıktı sınırına ulaştığı için yarıda kaldı. Kaldığın yerden devam et. Önceki kısmı tekrar etme, başa dönme ve yeni bir giriş yazma. Aynı düz metin biçimini koru, yatay çizgi veya tablo kullanma ve açıklamanı tamamlanmış bir sonuç cümlesiyle bitir.'
    });
  }

  return {
    answer: cleanPlainText(parts.join('\n\n')),
    truncated: finalLimitReached,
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
  if (rateLimited(ip)) {
    return send(res, 429, { error: 'Rate limit exceeded. Try again in a minute.' });
  }

  if (!API_KEY) {
    return send(res, 503, { error: 'Backend is missing GROQ_API_KEY environment variable.' });
  }

  try {
    const body = await readBody(req);
    if (!validFuel(body.fuel)) {
      return send(res, 400, { error: 'Valid calculated fuel plan with stint details is required.' });
    }

    const question = typeof body.question === 'string'
      ? body.question.trim().slice(0, 4000)
      : '';
    const exactPlan = buildCalculatedPlan(body.fuel);
    const userPrompt = [
      exactPlan,
      question ? `KULLANICININ EK SORUSU VEYA BAĞLAMI\n${question}` : 'Kullanıcı ek soru vermedi.',
      'Görev: Önce hesaplayıcının verdiği stint planının neden mantıklı olduğunu açıkla. Sonra her pitte ne kadar yakıt ekleneceğini, depoda ne kadar kalacağını ve varsa finiş rezervini yorumla. Kullanıcının ek sorusunu doğrudan yanıtla. Riskleri ve hangi bilgilerin sonucu değiştirebileceğini belirt.',
      'Kesin stint rakamlarını tekrar hesaplama veya değiştirme. Ortalama stint yakıtını yükleme miktarı olarak kullanma. Yanıtın 250 ila 500 kelime civarında, tamamlanmış ve yalnızca düz metin olsun. Markdown, tablo, yatay çizgi, tireli ayraç veya madde işareti kullanma.'
    ].join('\n\n');

    const completion = await getCompleteAnswer([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userPrompt }
    ]);

    const responseText = [
      'PITLAB HESAPLAYICISININ PLANI',
      exactPlan,
      'GROQ DEĞERLENDİRMESİ',
      completion.answer
    ].join('\n\n');

    return send(res, 200, {
      answer: responseText,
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
