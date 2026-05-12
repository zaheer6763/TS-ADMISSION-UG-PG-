// routes/colleges.js  v4.0 — fixed chatbot + gallery endpoint
const express = require('express');
const router  = express.Router();
const https   = require('https');
const { COLLEGES, buildKB, DIST } = require('../data/colleges');

function zone(r, c) {
  const ratio = r / c;
  return ratio <= 0.85 ? 'safe' : ratio <= 1.05 ? 'moderate' : 'tough';
}

// ── META (must be before /:id) ────────────────────────────
router.get('/meta/regions', (_req, res) =>
  res.json({ success: true, data: [...new Set(COLLEGES.map(c => c.region))].sort() })
);
router.get('/meta/courses', (req, res) => {
  let data = COLLEGES;
  if (req.query.level) data = data.filter(c => c.level === req.query.level.toUpperCase());
  res.json({ success: true, data: [...new Set(data.flatMap(c => c.courses))].sort() });
});

// ── LIST ──────────────────────────────────────────────────
router.get('/', (req, res) => {
  const { level, region, type, course } = req.query;
  let data = [...COLLEGES];
  if (level)  data = data.filter(c => c.level  === level.toUpperCase());
  if (region && region !== 'ALL') data = data.filter(c => c.region === region.toUpperCase());
  if (type   && type   !== 'ALL') data = data.filter(c => c.type   === type.toUpperCase());
  if (course) data = data.filter(c => c.courses.includes(course.toUpperCase()));
  res.json({ success: true, count: data.length, data });
});

// ── PREDICT ───────────────────────────────────────────────
router.post('/predict', (req, res) => {
  const { rank, category, course, year, level, region, type } = req.body;
  if (!rank || isNaN(rank) || rank < 1)
    return res.status(400).json({ success: false, message: 'Invalid rank.' });

  const yr  = parseInt(year) || 2025;
  const ur  = parseInt(rank);
  const cat = (category || 'OC').toUpperCase();
  const lv  = (level    || 'UG').toUpperCase();
  const co  = (course   || 'CSE').toUpperCase();

  const results = COLLEGES
    .filter(c => {
      if (c.level !== lv) return false;
      if (!c.courses.includes(co)) return false;
      if (region && region !== 'ALL' && c.region !== region.toUpperCase()) return false;
      if (type   && type   !== 'ALL' && c.type   !== type.toUpperCase())   return false;
      return !!c.cutoffs[yr]?.[cat];
    })
    .map(c => {
      const cutoff = c.cutoffs[yr][cat];
      return {
        id: c.id, name: c.name, short: c.short, type: c.type,
        region: c.region, location: c.location, address: c.address,
        lat: c.lat, lng: c.lng, courses: c.courses,
        fee: c.fee[cat] || 0, cutoff, zone: zone(ur, cutoff),
        avgPackage: c.packages[yr], topRecruiter: c.topRecruiter,
        naac: c.naac, established: c.established, facilities: c.facilities,
        website: c.website,
      };
    })
    .sort((a, b) => a.cutoff - b.cutoff);

  const safe = results.filter(r => r.zone === 'safe');
  const mod  = results.filter(r => r.zone === 'moderate');
  const tgh  = results.filter(r => r.zone === 'tough');
  const tot  = results.length || 1;

  res.json({
    success: true,
    meta: { rank: ur, category: cat, course: co, year: yr, level: lv, total: results.length },
    zoneSummary: {
      safe:     { count: safe.length, pct: Math.round(safe.length / tot * 100) },
      moderate: { count: mod.length,  pct: Math.round(mod.length  / tot * 100) },
      tough:    { count: tgh.length,  pct: Math.round(tgh.length  / tot * 100) },
    },
    data: results,
  });
});

// ── AI CHATBOT ────────────────────────────────────────────
// Correctly proxies to Anthropic claude-sonnet-4-6 API
router.post('/chatbot', async (req, res) => {
  const { messages } = req.body;
  if (!messages || !Array.isArray(messages) || messages.length === 0)
    return res.status(400).json({ success: false, message: 'messages array required' });

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || apiKey === 'your_api_key_here') {
    return res.status(200).json({
      success: false,
      fallback: true,
      message: 'Set ANTHROPIC_API_KEY in .env to enable AI chatbot',
    });
  }

  const systemPrompt = buildChatSystemPrompt();
  const payload = JSON.stringify({
    model:      'claude-sonnet-4-6',
    max_tokens: 1024,
    system:     systemPrompt,
    messages:   messages.slice(-12), // last 12 messages for context
  });

  try {
    const apiResponse = await callAnthropicAPI(apiKey, payload);
    const reply = apiResponse.content?.[0]?.text;
    if (!reply) throw new Error('Empty response from Anthropic');
    res.json({ success: true, text: reply });
  } catch (err) {
    console.error('[Chatbot Error]', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
});

function callAnthropicAPI(apiKey, payload) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.anthropic.com',
      path:     '/v1/messages',
      method:   'POST',
      headers:  {
        'Content-Type':       'application/json',
        'x-api-key':          apiKey,
        'anthropic-version':  '2023-06-01',
        'Content-Length':     Buffer.byteLength(payload),
      },
    };

    const req = https.request(options, apiRes => {
      let raw = '';
      apiRes.on('data', chunk => { raw += chunk; });
      apiRes.on('end', () => {
        try {
          const parsed = JSON.parse(raw);
          if (parsed.error) reject(new Error(parsed.error.message || 'API error'));
          else resolve(parsed);
        } catch (e) {
          reject(new Error('Invalid JSON from Anthropic: ' + raw.slice(0, 200)));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => reject(new Error('Request timed out')));
    req.setTimeout(30000);
    req.write(payload);
    req.end();
  });
}

function buildChatSystemPrompt() {
  const kb = buildKB();
  return `You are TsAdmit AI, the smartest Telangana engineering & management college admission counsellor. You have COMPLETE knowledge of all 110+ colleges in Telangana.

## FULL COLLEGE DATABASE:
${kb}

## KEY FACTS YOU MUST KNOW:
- TS EAMCET → UG Engineering/Agriculture/Pharmacy admissions
- TS ICET → MBA, MCA (PG) admissions  
- TS PGECET → M.Tech / M.E. (PG) admissions
- Categories: OC (Open), BC-A, BC-B, BC-C, BC-D, BC-E, SC, ST, EWS
- SC/ST students pay ZERO fees at all government colleges
- Zone logic: Safe = your rank ≤ 85% of closing rank | Moderate = 85–105% | Tough = >105%
- Counselling: Web Options → Seat Allotment → Reporting → Document verification

## TOP COLLEGES QUICK REFERENCE:
- Best Govt UG (Hyderabad): JNTUH (OC rank ~2100), OUCE (~2800), Stanley (~7500)
- Best Govt UG (Warangal): KITSW (~3500), KUCE (~6000)
- Best Aided UG: CBIT (~4500), VCE (~5000), VNRVJIET (~5500), MJCET (~8000)
- Best Private UG: MGIT (~6500), GRIET (~7000), VBIT (~7800), BVRIT (~12000)
- Top PG: ISB (MBA ₹26L pkg), UoH, BITS Hyderabad, JNTUH PG
- Highest Packages: ISB ₹26L, BITS ₹18.5L, UoH ₹15.5L, Woxsen ₹14.5L, VNRVJIET ₹11.8L
- NAAC A+ colleges: JNTUH, CBIT, VNRVJIET, BVRIT, SIT-H, Woxsen, ISB, BITS-PG, NMIMS-H, UoH
- Fully residential: RGUKT Basar, RGUKT Nizamabad

## RESPONSE GUIDELINES:
- Be friendly, encouraging and professional
- Use bullet points for lists, tables for comparisons  
- For rank queries: mention Safe/Moderate/Tough zone
- For college comparisons: include fee, package, NAAC, location, facilities
- Keep answers under 300 words unless detailed comparison is needed
- Always end with a helpful follow-up suggestion
- If data unavailable, say so honestly`;
}

// ── GET/:id ───────────────────────────────────────────────
router.get('/:id', (req, res) => {
  const c = COLLEGES.find(x => x.id === parseInt(req.params.id));
  if (!c) return res.status(404).json({ success: false, message: 'Not found' });
  res.json({ success: true, data: c });
});

router.get('/:id/cutoffs', (req, res) => {
  const c = COLLEGES.find(x => x.id === parseInt(req.params.id));
  if (!c) return res.status(404).json({ success: false, message: 'Not found' });
  res.json({ success: true, name: c.name, data: { cutoffs: c.cutoffs } });
});

router.get('/:id/packages', (req, res) => {
  const c = COLLEGES.find(x => x.id === parseInt(req.params.id));
  if (!c) return res.status(404).json({ success: false, message: 'Not found' });
  res.json({ success: true, name: c.name, data: { packages: c.packages, topRecruiter: c.topRecruiter } });
});

// ── GALLERY — serves real street-view + portal images ─────
router.get('/:id/gallery', (req, res) => {
  const c = COLLEGES.find(x => x.id === parseInt(req.params.id));
  if (!c) return res.status(404).json({ success: false, message: 'Not found' });
  res.json({
    success: true,
    name: c.name,
    website: c.website,
    data: {
      gallery:    c.gallery,
      facilities: c.facilities,
      highlights: c.highlights,
      mapEmbed:   `https://maps.google.com/maps?q=${encodeURIComponent(c.name + ' ' + c.address)}&t=k&z=16&output=embed`,
      streetView: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${c.lat},${c.lng}`,
      mapsUrl:    `https://www.google.com/maps/search/${encodeURIComponent(c.name + ' ' + c.address)}/@${c.lat},${c.lng},17z`,
    },
  });
});

module.exports = router;
