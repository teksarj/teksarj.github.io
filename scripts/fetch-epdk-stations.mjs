/**
 * EPDK şarj istasyonları API'sinden veri çekip docs/stations.json üretir.
 * Uygulama bu dosyayı app.json > extra.stationsUrl üzerinden okur (GitHub Pages).
 *
 * EPDK API'si GET isteğinde JSON gövde (body) bekliyor; tarayıcı ve React Native
 * bunu gönderemediği için veri sunucu tarafında (GitHub Actions) çekilir.
 * Kullanım: node scripts/fetch-epdk-stations.mjs [--raw]
 *
 * NOT: API yanıtının alan adları henüz doğrulanmadı. İlk çalıştırmada --raw ile
 * docs/epdk-raw.json kaydedilir ve aşağıdaki pick() eşlemeleri gerekirse düzeltilir.
 */
import https from 'node:https';
import fs from 'node:fs';

const BRAND_ALIASES = {
  zes: ['zes', 'zorlu'], esarj: ['eşarj', 'esarj', 'enerjisa'], trugo: ['trugo', 'togg'], voltrun: ['voltrun'],
  beefull: ['beefull'], sharz: ['sharz'], tesla: ['tesla'], astor: ['astor'], wat: ['wat '], otopriz: ['otopriz'],
  aksa: ['aksa'], poepower: ['petrol ofisi', 'e-power', 'epower'], shell: ['shell'], '5sarj': ['5 şarj', '5şarj', '5sarj'],
};
const matchBrand = (s = '') => {
  const o = ` ${String(s).toLocaleLowerCase('tr-TR')} `;
  return Object.keys(BRAND_ALIASES).find((id) => BRAND_ALIASES[id].some((a) => o.includes(a)));
};

function getWithBody(body) {
  const data = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = https.request(
      { host: 'apigateway.epdk.gov.tr', path: '/sarjIstasyonlari/', method: 'GET',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), Accept: 'application/json' } },
      (res) => { let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => resolve({ status: res.statusCode, text: t })); },
    );
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

/** "FULL ELEKTRİKLİ ARAÇLAR ŞARJ AĞI ... A.Ş." → "Full" */
const STOP = /^(ELEKTRİKLİ|ELEKTRIKLI|ŞARJ|SARJ|ENERJİ|ENERJI|TİCARET|TICARET|SANAYİ|SANAYI|ANONİM|ANONIM|LİMİTED|LIMITED|A\.Ş\.?|LTD\.?|ŞTİ\.?|ARAÇ|ARAÇLAR|İŞLETMECİLİĞİ|HİZMETLERİ|YATIRIM|TEKNOLOJİ|TEKNOLOJİLERİ|MOBİLİTE|ELEKTRİK|PETROL|AKARYAKIT|ÜRÜNLERİ|DAĞITIM|PAZARLAMA|VE|İNŞAAT|OTOMOTİV)$/;
function shortName(unvan = '') {
  const words = String(unvan).trim().split(/\s+/).filter(Boolean);
  const out = [];
  let i = 0;
  for (; i < words.length; i++) { if (STOP.test(words[i].toLocaleUpperCase('tr-TR')) && out.length) break; out.push(words[i]); if (out.length === 3) break; }
  // Tek kelime kalırsa ("AYHAN ENERJİ A.Ş." -> "Ayhan") kişi adı gibi duruyor: sektör kelimesini de ekle ("Ayhan Enerji").
  if (out.length === 1 && words[i] && SECTOR.test(words[i].toLocaleUpperCase('tr-TR'))) out.push(words[i]);
  return out.map(cap).join(' ') || unvan;
}
const cap = (w) => w.charAt(0) + w.slice(1).toLocaleLowerCase('tr-TR');
const SECTOR = /^(ŞARJ|SARJ|ENERJİ|ENERJI|ELEKTRİK|ELEKTRIK|PETROL|AKARYAKIT|OTOMOTİV|OTOMOTIV|İNŞAAT|INSAAT)$/;
const pick = (o, keys) => { for (const k of keys) if (o?.[k] != null && o[k] !== '') return o[k]; return undefined; };
const num = (v) => (v == null ? NaN : Number(String(v).replace(',', '.')));

// Not: boş gövde ({}) tüm kayıtları döndürür (Aralık 2026'da ~17.000 istasyon).
// API'nin günlük kotası düşük: günde bir kez çağırın.
const res = await getWithBody({});
console.log('EPDK HTTP', res.status, res.text.length, 'bayt');
if (res.status !== 200) { console.error(res.text.slice(0, 500)); process.exit(1); }
const json = JSON.parse(res.text);
const OUT = process.env.OUT_DIR ?? 'docs';
fs.mkdirSync(OUT, { recursive: true });

const cols = json.columnNames ?? [];
const raw = Array.isArray(json) ? json : json.result ?? json.data ?? [];
// Satırlar nesne ya da columnNames sırasında dizi olabilir
const rows = raw.map((r) => (Array.isArray(r) && cols.length ? Object.fromEntries(cols.map((c, i) => [c, r[i]])) : r));
console.log('Kayıt sayısı:', rows.length, '| numRows:', json.numRows);
console.log('Örnek kayıt:', JSON.stringify(rows[0]).slice(0, 800));
if (process.argv.includes('--raw')) fs.writeFileSync(`${OUT}/epdk-sample.json`, JSON.stringify({ columnNames: cols, numRows: json.numRows, sample: rows.slice(0, 30) }, null, 1));

/** Soket listesinden AC/DC sayısı ve en yüksek gücü çıkarır (alan adları değişebildiği için esnek). */
function sockets(v) {
  let list = v;
  if (typeof v === 'string') { try { list = JSON.parse(v); } catch { list = v.split(/[;,|]/); } }
  if (!Array.isArray(list)) list = list ? [list] : [];
  let ac = 0, dc = 0, maxKw = 0;
  for (const sk of list) {
    const text = (typeof sk === 'string' ? sk : JSON.stringify(sk)).toLocaleUpperCase('tr-TR');
    const isDc = /\bDC\b|CCS|CHADEMO/.test(text);
    const isAc = /\bAC\b|TYPE ?2|TİP ?2/.test(text);
    const count = typeof sk === 'object' ? Number(pick(sk, ['adet', 'soketSayisi', 'sayi'])) || 1 : 1;
    if (isDc) dc += count; else if (isAc) ac += count;
    const kw = typeof sk === 'object' ? num(pick(sk, ['guc', 'gucKw', 'soketGucu', 'kw', 'maksimumGuc'])) : num((text.match(/(\d+[.,]?\d*)\s*KW/) ?? [])[1]);
    if (Number.isFinite(kw)) maxKw = Math.max(maxKw, kw);
  }
  return { ac, dc, maxKw };
}

function stationId(no, i) {
  const digits = String(no ?? '').replace(/\D/g, '');
  return digits ? `epdk-${digits}` : `epdk-x${i}`;
}

const stations = rows.map((r, i) => {
  // Not: EPDK'daki "marka" alanı şarj cihazının üreticisidir, operatör değil. Operatör unvanı esas alınır.
  if (r.hizmetSekli && r.hizmetSekli !== 'HALKA_ACIK') return null;
  const operator = String(pick(r, ['sarjAgiIsletmecisiUnvan', 'sarjIstasyonuIsletmecisi']) ?? '');
  const brandText = shortName(operator);
  const brandId = matchBrand(operator) ?? matchBrand(pick(r, ['sarjIstasyonuAdi'])) ?? 'diger';
  const lat = num(pick(r, ['enlem', 'latitude', 'lat']));
  const lng = num(pick(r, ['boylam', 'longitude', 'lng', 'lon']));
  // Türkiye sınırları dışındaki/hatalı koordinatları ele
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 35.5 || lat > 42.5 || lng < 25.5 || lng > 45) return null;
  const { ac, dc, maxKw } = sockets(r.soketler);
  const adres = String(pick(r, ['adres']) ?? '');
  const st = {
    // Kimlik yalnızca rakamlardan oluşur: "ŞRJ/7918" içindeki "/" uygulamada sayfa yolunu bozuyordu.
    id: stationId(pick(r, ['sarjIstasyonuNo']), i),
    brandId,
    name: String(pick(r, ['sarjIstasyonuAdi']) ?? brandText),
    city: (() => { const c = adres.split(/[\/,]/).map((x) => x.trim()).filter(Boolean).slice(-1)[0] ?? ''; return c.charAt(0) + c.slice(1).toLocaleLowerCase('tr-TR'); })(),
    lat, lng, ac, dc, maxKw,
  };
  if (brandId === 'diger') st.operator = brandText || operator;
  return st;
}).filter(Boolean);

fs.writeFileSync(`${OUT}/stations.json`, JSON.stringify(stations));
// Kısa ad -> EPDK'daki tam lisans sahibi unvanı ("Ayhan" gibi kısaltmaların kime ait olduğunu göstermek için)
const fullNames = {};
rows.forEach((r) => {
  const operator = String(pick(r, ['sarjAgiIsletmecisiUnvan', 'sarjIstasyonuIsletmecisi']) ?? '').trim();
  if (operator) fullNames[shortName(operator)] ??= operator;
});
fs.writeFileSync(`${OUT}/operators.json`, JSON.stringify(fullNames));
const byBrand = {};
stations.forEach((s) => (byBrand[s.brandId] = (byBrand[s.brandId] ?? 0) + 1));
console.log('stations.json yazıldı:', stations.length, 'istasyon', JSON.stringify(byBrand));
