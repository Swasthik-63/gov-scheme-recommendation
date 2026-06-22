const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = 5000;

app.use(cors());
app.use(express.json());

// ─── Load Schemes ─────────────────────────────────────────────────────────────
const schemesPath = path.join(__dirname, 'schemes.json');
let schemes = [];
try {
  const data = fs.readFileSync(schemesPath, 'utf8');
  schemes = JSON.parse(data);
  console.log(`Loaded ${schemes.length} schemes.`);
} catch (err) {
  console.error('Error loading schemes.json:', err.message);
}

// ═════════════════════════════════════════════════════════════════════════════
// DETECTION MAPS
// ═════════════════════════════════════════════════════════════════════════════

// ─── State Detection ──────────────────────────────────────────────────────────
const STATE_KEYWORD_MAP = {
  'Karnataka':         ['karnataka', 'bengaluru', 'bangalore', 'mysuru', 'mysore', 'hubli', 'mangaluru'],
  'Maharashtra':       ['maharashtra', 'mumbai', 'pune', 'nagpur', 'nashik', 'aurangabad', 'thane'],
  'Tamil Nadu':        ['tamil nadu', 'tamilnadu', 'chennai', 'coimbatore', 'madurai', 'salem', 'trichy', 'tiruchirappalli'],
  'Delhi':             ['delhi', 'new delhi', 'ncr', 'gnct'],
  'Kerala':            ['kerala', 'thiruvananthapuram', 'trivandrum', 'kochi', 'kozhikode', 'thrissur', 'calicut'],
  'Gujarat':           ['gujarat', 'ahmedabad', 'surat', 'vadodara', 'rajkot', 'gandhinagar'],
  'Punjab':            ['punjab', 'ludhiana', 'amritsar', 'jalandhar', 'patiala', 'chandigarh'],
  'Rajasthan':         ['rajasthan', 'jaipur', 'jodhpur', 'udaipur', 'kota', 'bikaner', 'ajmer'],
  'Uttar Pradesh':     ['uttar pradesh', 'lucknow', 'kanpur', 'agra', 'varanasi', 'meerut', 'allahabad', 'prayagraj', 'u.p.'],
  'West Bengal':       ['west bengal', 'kolkata', 'calcutta', 'howrah', 'siliguri', 'wbidc', 'silpasathi', 'wbocwwb', 'wbtdc'],
  'Andhra Pradesh':    ['andhra pradesh', 'amaravati', 'visakhapatnam', 'vijayawada', 'andhrabrahmin'],
  'Telangana':         ['telangana', 'hyderabad', 'warangal', 'nizamabad'],
  'Madhya Pradesh':    ['madhya pradesh', 'm.p.', 'bhopal', 'indore', 'gwalior', 'jabalpur', 'mpbocwwb'],
  'Chhattisgarh':      ['chhattisgarh', 'raipur', 'bhilai', 'bilaspur', 'cbocwwb'],
  'Odisha':            ['odisha', 'orissa', 'bhubaneswar', 'cuttack', 'rourkela'],
  'Bihar':             ['bihar', 'patna', 'gaya', 'bhagalpur', 'muzaffarpur'],
  'Jharkhand':         ['jharkhand', 'ranchi', 'jamshedpur', 'dhanbad', 'bokaro'],
  'Assam':             ['assam', 'guwahati', 'dibrugarh', 'silchar'],
  'Himachal Pradesh':  ['himachal pradesh', 'shimla', 'manali', 'dharamshala'],
  'Uttarakhand':       ['uttarakhand', 'uttaranchal', 'dehradun', 'haridwar', 'rishikesh'],
  'Haryana':           ['haryana', 'gurugram', 'gurgaon', 'faridabad', 'rohtak', 'hisar'],
  'Goa':               ['goa', 'panaji', 'margao', 'vasco'],
  'Manipur':           ['manipur', 'imphal'],
  'Meghalaya':         ['meghalaya', 'shillong'],
  'Tripura':           ['tripura', 'agartala'],
  'Nagaland':          ['nagaland', 'kohima', 'dimapur'],
  'Arunachal Pradesh': ['arunachal pradesh', 'itanagar'],
  'Mizoram':           ['mizoram', 'aizawl'],
  'Sikkim':            ['sikkim', 'gangtok'],
  'Jammu & Kashmir':   ['jammu', 'kashmir', 'srinagar', 'jkbocwwb'],
  'Puducherry':        ['puducherry', 'pondicherry'],
};

// ─── Category Detection ────────────────────────────────────────────────────────
// Each entry: { matchPhrases, category }
// matchPhrases are checked against the full scheme text.
// Rule: a scheme is "restricted" to a category only when EXCLUSIVE phrases are found.
// General phrases (e.g. "all categories") neutralise the restriction.
const SC_PHRASES = [
  'scheduled caste', 'scheduled castes', ' sc ', '(sc)', 'sc/st',
  'dalit', 'harijan', 'depressed class',
  'sc certificate', 'sc community', 'caste certificate',
  'backward caste', 'ex-untouchable',
];
const ST_PHRASES = [
  'scheduled tribe', 'scheduled tribes', ' st ', '(st)', 'sc/st',
  'tribal', 'adivasi', 'vanvasi', 'indigenous community',
  'st certificate', 'st community', 'tribe community',
  'schedule tribe',  // typo present in schemes.json
];
const OBC_PHRASES = [
  'other backward class', 'other backward classes',
  ' obc ', '(obc)', 'backward class', 'backward classes',
  'obc certificate', 'obc community',
];
// Phrases that explicitly open a scheme to EVERYONE — neutralise category restriction
const OPEN_PHRASES = [
  'all categories', 'all castes', 'any caste', 'regardless of caste',
  'irrespective of caste', 'open to all', 'general category',
  'general public', 'without caste', 'applicable to all',
  'all communities', 'any community', 'all eligible citizens',
  'regardless of religion', 'any gender', 'all religion',
  'all citizens',
];

/**
 * Returns the set of restricted categories for a scheme based on text analysis.
 * Returns [] (empty) if the scheme is open to all categories.
 *
 * Strategy:
 *   1. If scheme has an explicit `category` array → use that directly.
 *   2. Otherwise scan text:
 *      a. If any OPEN_PHRASE is found → scheme is unrestricted (return []).
 *      b. Collect which of SC / ST / OBC phrases appear.
 *      c. If none found → unrestricted (return []).
 *      d. Return only the matching restricted categories.
 */
function detectCategories(scheme, schemeText) {
  // Priority 1: Explicit category field (structured format)
  const explicit = toArray(
    scheme.category ?? scheme.categories ?? scheme.eligibility?.category ?? null
  );
  if (explicit.length > 0) return explicit;

  // Priority 2: Text-based detection
  // If any "open to all" neutraliser phrase is present → unrestricted
  if (OPEN_PHRASES.some((p) => schemeText.includes(p))) return [];

  const restricted = new Set();

  if (SC_PHRASES.some((p) => schemeText.includes(p))) restricted.add('sc');
  if (ST_PHRASES.some((p) => schemeText.includes(p))) restricted.add('st');
  if (OBC_PHRASES.some((p) => schemeText.includes(p))) restricted.add('obc');

  // If SC or ST found together → add the other automatically (SC/ST schemes usually cover both)
  if (restricted.has('sc') || restricted.has('st')) {
    restricted.add('sc');
    restricted.add('st');
  }

  return [...restricted]; // [] means unrestricted
}

// ─── Occupation Detection ──────────────────────────────────────────────────────
const OCCUPATION_KEYWORD_MAP = {
  'farmer / agriculture':   ['farmer', 'agriculture', 'kisan', 'crop', 'horticulture', 'fisherman', 'fisheries', 'fishing', 'agri', 'cultivat'],
  'student / research':     ['student', 'scholarship', 'education', 'degree', 'college', 'school', 'university', 'research', 'academic', 'coaching', 'pre-matric', 'post-matric'],
  'entrepreneur / startup': ['entrepreneur', 'startup', 'msme', 'enterprise', 'business', 'industry', 'trade', 'manufacturing', 'powerloom', 'textile', 'tourism', 'msme'],
  'daily wage worker':      ['worker', 'labour', 'laborer', 'wage', 'construction', 'shramik', 'mazdoor', 'unorganised', 'migrant', 'bocw', 'building worker', 'sanitation'],
  'other / professional':   ['professional', 'salaried', 'government employee', 'doctor', 'engineer', 'teacher', 'nurse'],
};

function detectOccupationsFromText(schemeText) {
  const detected = new Set();
  for (const [occ, keywords] of Object.entries(OCCUPATION_KEYWORD_MAP)) {
    if (keywords.some((kw) => schemeText.includes(kw))) detected.add(occ);
  }
  return [...detected];
}

// ─── State Detection ──────────────────────────────────────────────────────────
function detectStatesFromText(schemeText) {
  const matched = [];
  for (const [stateName, keywords] of Object.entries(STATE_KEYWORD_MAP)) {
    if (keywords.some((kw) => schemeText.includes(kw))) {
      matched.push(stateName.toLowerCase());
    }
  }
  return matched;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
const norm = (s) => (s || '').toString().toLowerCase().trim();

function toArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.map(norm);
  return [norm(val)];
}

function truncate(str, maxLen) {
  if (!str) return '';
  const s = str.toString();
  return s.length > maxLen ? s.substring(0, maxLen - 3) + '...' : s;
}

// ═════════════════════════════════════════════════════════════════════════════
// /api/match-schemes ENDPOINT
// ═════════════════════════════════════════════════════════════════════════════
app.post('/api/match-schemes', (req, res) => {
  const {
    age        = 0,
    income     = 0,
    gender     = '',
    state      = '',
    occupation = '',
    category   = '',
    query      = '',
  } = req.body;

  const userAge      = parseInt(age, 10)  || 0;
  const userIncome   = parseFloat(income) || 0;
  const userGender   = norm(gender);      // "male" | "female" | "other"
  const userState    = norm(state);       // e.g. "kerala"
  const userOcc      = norm(occupation);  // e.g. "farmer / agriculture"
  const userCategory = norm(category);    // "general" | "obc" | "sc" | "st"

  const queryWords = query
    ? query.toLowerCase().split(/\W+/).filter((w) => w.length > 2)
    : [];

  const results = [];

  for (const scheme of schemes) {
    // ── Build full-text search blob ──────────────────────────────────────────
    const eligText =
      typeof scheme.eligibility === 'object'
        ? JSON.stringify(scheme.eligibility)
        : (scheme.eligibility || '');

    const schemeText = [
      scheme.scheme_name || scheme.name || '',
      scheme.details     || scheme.description || '',
      scheme.tags        || '',
      eligText,
      scheme.schemeCategory || '',
    ].join(' ').toLowerCase();

    // ════════════════════════════════════════════════════════════════════════
    // FILTER 1 — STATE
    // ════════════════════════════════════════════════════════════════════════
    const schemeLevel = norm(scheme.level || '');
    const isCentral   = schemeLevel === 'central';

    if (!isCentral) {
      const explicitStates = toArray(scheme.state ?? scheme.states ?? null);
      if (explicitStates.length > 0) {
        const isAllIndia = explicitStates.includes('all india');
        if (!isAllIndia && userState && !explicitStates.includes(userState)) {
          continue; // ❌ Explicit state mismatch
        }
      } else {
        const detectedStates = detectStatesFromText(schemeText);
        if (detectedStates.length > 0 && userState && !detectedStates.includes(userState)) {
          continue; // ❌ Text-detected state mismatch
        }
      }
    }

    // ════════════════════════════════════════════════════════════════════════
    // FILTER 2 — GENDER
    // ════════════════════════════════════════════════════════════════════════
    const schemeGenders = toArray(
      scheme.gender ?? scheme.eligibility?.gender ?? null
    );
    if (schemeGenders.length > 0 && userGender) {
      if (!schemeGenders.includes(userGender)) continue; // ❌ Gender mismatch
    }

    // ════════════════════════════════════════════════════════════════════════
    // FILTER 3 — OCCUPATION
    // ════════════════════════════════════════════════════════════════════════
    let schemeOccupations = toArray(
      scheme.occupation ?? scheme.eligibility?.occupation ?? null
    );
    if (schemeOccupations.length === 0) {
      schemeOccupations = detectOccupationsFromText(schemeText);
    }
    if (schemeOccupations.length > 0 && userOcc) {
      if (!schemeOccupations.includes(userOcc)) continue; // ❌ Occupation mismatch
    }

    // ════════════════════════════════════════════════════════════════════════
    // FILTER 4 — CATEGORY  ← NEW STRICT FILTER
    // ════════════════════════════════════════════════════════════════════════
    const schemeCategories = detectCategories(scheme, schemeText);

    if (schemeCategories.length > 0 && userCategory) {
      // Scheme IS restricted — user's category must be in the allowed list
      if (!schemeCategories.includes(userCategory)) {
        continue; // ❌ Category mismatch — EXCLUDE (e.g. SC/ST scheme → OBC user)
      }
    }
    // If schemeCategories is empty → scheme open to all → ✅ passes

    // ════════════════════════════════════════════════════════════════════════
    // FILTER 5 — INCOME / AGE THRESHOLDS
    // ════════════════════════════════════════════════════════════════════════
    if (scheme.maxIncome && userIncome > scheme.maxIncome) continue;
    if (scheme.minAge    && userAge    < scheme.minAge)    continue;
    if (scheme.maxAge    && userAge    > scheme.maxAge)    continue;

    // ════════════════════════════════════════════════════════════════════════
    // SCORING
    // ════════════════════════════════════════════════════════════════════════
    let score = 0;

    // Occupation match → +3
    if (schemeOccupations.length > 0 && userOcc && schemeOccupations.includes(userOcc)) {
      score += 3;
    }

    // State match → +2 (or +1 for central)
    if (isCentral) {
      score += 1;
    } else {
      const explicitStates = toArray(scheme.state ?? scheme.states ?? null);
      const detectedStates = explicitStates.length > 0
        ? explicitStates
        : detectStatesFromText(schemeText);
      if (userState && detectedStates.includes(userState)) score += 2;
    }

    // Gender match → +2
    if (schemeGenders.length > 0 && userGender && schemeGenders.includes(userGender)) {
      score += 2;
    }

    // Category match → +1 (targeted scheme that user qualifies for)
    if (schemeCategories.length > 0 && userCategory && schemeCategories.includes(userCategory)) {
      score += 1;
    }

    // NLP query bonus
    if (queryWords.length > 0) {
      const hits = queryWords.filter((w) => schemeText.includes(w)).length;
      score += hits;
    }

    // ════════════════════════════════════════════════════════════════════════
    // REASON GENERATION
    // ════════════════════════════════════════════════════════════════════════
    const displayGender   = gender   || 'Citizen';
    const displayOcc      = occupation || 'Professional';
    const displayState    = state    || 'your state';
    const displayCategory = category ? ` (${category.toUpperCase()})` : '';

    let reason;
    if (isCentral) {
      reason = `Available across India. Matches your profile as a ${displayGender} ${displayOcc}${displayCategory}.`;
    } else {
      reason = `Matches your profile as a ${displayGender} ${displayOcc}${displayCategory} in ${displayState}.`;
    }

    // ════════════════════════════════════════════════════════════════════════
    // RESPONSE OBJECT
    // ════════════════════════════════════════════════════════════════════════
    const rawDesc          = scheme.details || scheme.description || '';
    const shortDescription = truncate(rawDesc, 120);

    const rawBenefit = typeof scheme.benefits === 'string'
      ? scheme.benefits
      : Array.isArray(scheme.benefits) ? (scheme.benefits[0] || '') : '';
    const benefit = truncate(rawBenefit, 200);

    const responseCategoryLabel =
      schemeCategories.length > 0
        ? schemeCategories.map((c) => c.toUpperCase()).join(', ')
        : 'All';

    results.push({
      name:             scheme.scheme_name || scheme.name || 'Government Scheme',
      shortDescription,
      benefit,
      reason,
      score,
      // Preserved for frontend fallback
      description:      shortDescription,
      benefits:         benefit ? [benefit] : [],
      category:         responseCategoryLabel,
      level:            scheme.level || 'State',
    });
  }

  // Sort by score descending, return top 15
  results.sort((a, b) => b.score - a.score);
  const top15 = results.slice(0, 15).map(
    ({ name, shortDescription, benefit, reason, score, description, benefits, category, level }) =>
      ({ name, shortDescription, benefit, reason, score, description, benefits, category, level })
  );

  res.json(top15);
});

// ─── Health Check ─────────────────────────────────────────────────────────────
app.get('/api/health', (_req, res) =>
  res.json({ status: 'ok', schemes: schemes.length })
);

// ─── Root endpoint ────────────────────────────────────────────────────────────
app.get('/api', (_req, res) =>
  res.json({ message: 'Government Scheme Recommendation API', version: '1.0.0' })
);

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`Recommendation Backend running on http://localhost:${PORT}`);
});
