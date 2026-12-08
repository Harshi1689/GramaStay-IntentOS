const EMBEDDING_DIMS = 256;

const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "if", "then", "is", "are", "was", "were",
  "be", "been", "being", "have", "has", "had", "do", "does", "did", "will", "would",
  "can", "could", "should", "may", "might", "i", "me", "my", "you", "your", "we",
  "our", "they", "their", "it", "its", "this", "that", "these", "those", "to", "of",
  "in", "on", "at", "for", "from", "by", "with", "about", "as", "into", "please",
  "want", "need", "let", "get", "give", "tell",
]);

const SYNONYM_MAP = {
  favourites: "saved",
  favorites: "saved",
  favourite: "saved",
  favorite: "saved",
  bookmarks: "saved",
  bookmark: "saved",
  shortlist: "saved",
  shortlisted: "saved",
  wishlists: "saved",
  wishlist: "saved",
  checkout: "payment",
  pay: "payment",
  paying: "payment",
  billing: "payment",
  razorpay: "payment",
  transaction: "payment",
  transactions: "payment",
  upi: "payment",
  card: "payment",
  bookings: "booking",
  booked: "booking",
  reserve: "booking",
  reservation: "booking",
  reservations: "booking",
  trips: "booking",
  homestay: "stay",
  homestays: "stay",
  stays: "stay",
  properties: "stay",
  property: "stay",
  cottage: "stay",
  villa: "stay",
  listings: "stay",
  listing: "stay",
  accommodations: "stay",
  accommodation: "stay",
  cancellation: "cancel",
  cancellations: "cancel",
  refund: "cancel",
  refunds: "cancel",
  policy: "rules",
  policies: "rules",
  faq: "help",
  questions: "help",
  profile: "account",
  settings: "account",
  user: "account",
  history: "activity",
  searches: "search",
  previous: "recent",
  past: "recent",
  homepage: "home",
  landing: "home",
  explore: "browse",
  discover: "browse",
  dogs: "petfriendly",
  dog: "petfriendly",
  pets: "petfriendly",
  pet: "petfriendly",
  wifi: "wifi",
  wireless: "wifi",
  internet: "wifi",
  meals: "breakfast",
  homemade: "breakfast",
};

function lightStem(word) {
  if (SYNONYM_MAP[word]) return SYNONYM_MAP[word];
  let w = word;
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith("es")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  return SYNONYM_MAP[w] || w;
}

function normalizeAndTokenize(text) {
  const rawTokens = String(text || "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const tokens = [];
  for (const raw of rawTokens) {
    if (STOPWORDS.has(raw)) continue;
    const canonical = lightStem(raw);
    if (canonical && !STOPWORDS.has(canonical)) {
      tokens.push(canonical);
    }
  }
  return tokens;
}

function fnv1aHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Generates a deterministic 256-dimensional L2-normalized local embedding vector
 * combining canonical unigrams, word bigrams, and 3-char subword trigrams.
 */
function embedText(text, dims = EMBEDDING_DIMS) {
  const vec = new Array(dims).fill(0);
  const tokens = normalizeAndTokenize(text);
  if (tokens.length === 0) return vec;

  const addFeature = (feat, weight) => {
    const hash = fnv1aHash(feat);
    const idx = hash % dims;
    const sign = (hash & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    addFeature(`u:${tok}`, 1.8);

    if (i < tokens.length - 1) {
      addFeature(`b:${tok}_${tokens[i + 1]}`, 1.4);
    }

    if (tok.length >= 4) {
      for (let j = 0; j <= tok.length - 3; j++) {
        addFeature(`c:${tok.slice(j, j + 3)}`, 0.45);
      }
    }
  }

  let normSq = 0;
  for (let i = 0; i < dims; i++) {
    normSq += vec[i] * vec[i];
  }
  if (normSq === 0) return vec;
  const invNorm = 1 / Math.sqrt(normSq);
  for (let i = 0; i < dims; i++) {
    vec[i] = Number((vec[i] * invNorm).toFixed(6));
  }
  return vec;
}

function cosineSimilarity(vecA = [], vecB = []) {
  const len = Math.min(vecA.length, vecB.length);
  if (len === 0) return 0;
  let dot = 0;
  for (let i = 0; i < len; i++) {
    dot += vecA[i] * vecB[i];
  }
  return Math.max(0, Math.min(1, dot));
}

function isInformationalRagQuery(rawPrompt) {
  const text = String(rawPrompt || "").trim();
  const lower = text.toLowerCase();

  // Never route pure navigation commands or listing creation to RAG
  if (
    /^(?:go\s+to|open|take\s+me\s+to|navigate\s+to|proceed\s+to)\b/i.test(lower) &&
    !/\b(policy|policies|faq|rules|cancellation|refund|how\s+does|waterfall|meals)\b/i.test(lower)
  ) {
    return false;
  }

  const questionStarters =
    /^(?:what|how|when|where|why|which|are|is|do|does|can|tell\s+me|explain)\b/i.test(lower) ||
    text.includes("?");

  const ragKeywords =
    /\b(cancell?ation|refund|policy|policies|faq|house\s*rules?|check-?in\s+time|check-?out\s+time|timing|pet[\s-]?friendly|dogs?\s+allowed|waterfall|homemade\s+meals|amenities\s+in|how\s+(?:do|does)\s+payment|razorpay|kyc|safe|safety|quiet\s+hours)\b/i.test(
      lower
    );

  // Never treat listing creation/edit/deletion or multi-action booking workflows as passive RAG Q&A
  const isActionCommand =
    /\b(create|publish|delete|remove|update|edit|list\s+(?:a|my)?\s*new|property\s+title\s+is|set\s+(?:the\s+)?price|book\s+(?:this|it|now)|reserve\s+it|save\s+(?:the|this)|compare\s+(?:three|two|\d+))\b/i.test(
      lower
    );

  if (isActionCommand) return false;
  if (ragKeywords) return true;
  if (questionStarters && /\b(policy|refund|cancel|faq|payment|work|rule|pet|breakfast|view|estate|amenities|about)\b/i.test(lower)) {
    return true;
  }
  return false;
}

module.exports = {
  EMBEDDING_DIMS,
  normalizeAndTokenize,
  embedText,
  cosineSimilarity,
  isInformationalRagQuery,
};
