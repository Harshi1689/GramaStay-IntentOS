const Listing = require("../models/listing");
const RagDocument = require("../models/ragDocument");
const {
  normalizeAndTokenize,
  embedText,
  cosineSimilarity,
} = require("./localNlp");

const DOMAIN_KNOWLEDGE_DOCS = [
  {
    docId: "policy:cancellation",
    sourceType: "policy",
    title: "Cancellation & Refund Policy",
    location: "All GramaStay Destinations",
    url: "/terms",
    content:
      "GramaStay Standard Cancellation Policy: Travelers receive a 100% full refund when cancelling at least 48 hours before check-in (2:00 PM / 1:00 PM IST). Cancellations made 24 to 48 hours before check-in qualify for a 50% refund of the nightly subtotal. Cancellations within 24 hours of check-in are non-refundable unless the host cancels or weather forces closure, in which case a full 100% refund is issued. Failed or cancelled payments never confirm a booking or charge your account.",
    metadata: { topic: "cancellation" },
  },
  {
    docId: "faq:payment-checkout",
    sourceType: "booking_guide",
    title: "Booking & Razorpay Test Mode Checkout Guide",
    location: "Platform Checkout",
    url: "/payment",
    content:
      "How Booking and Payment Work on GramaStay: First search and compare verified homestays, confirm check-in and check-out dates along with guest count, and open Checkout. GramaStay supports UPI (Google Pay, PhonePe, Paytm, QR), Credit Cards, Debit Cards, Net Banking, and Wallets via Razorpay Test Mode. Your CVV, UPI PIN, and full card numbers are never stored in GramaStay servers or MongoDB. All orders are verified on the backend via HMAC-SHA256 payment signatures before a booking switches from Pending Payment to Confirmed.",
    metadata: { topic: "payment" },
  },
  {
    docId: "faq:checkin-house-rules",
    sourceType: "faq",
    title: "Standard Check-in, Check-out & House Rules FAQ",
    location: "All GramaStay Properties",
    url: "/listings",
    content:
      "Check-in, Check-out and Guest Rules FAQ: Most GramaStay homestays offer check-in from 1:00 PM IST and check-out by 11:00 AM IST. Guests must carry valid government photo ID at arrival. Quiet hours generally begin after 10:00 PM, smoking indoors is prohibited, and pet-friendly rules vary by host — filter by pet-friendly or inspect the property detail page before booking.",
    metadata: { topic: "house_rules" },
  },
  {
    docId: "faq:host-onboarding",
    sourceType: "faq",
    title: "Host Onboarding & Property Listing FAQ",
    location: "Host Dashboard",
    url: "/profile",
    content:
      "How Hosts List Properties on GramaStay: Switch your account to Host Mode on your Profile page, then open Intent Workspace and describe your stay in plain English or fill the Create Listing form directly. Extracted fields (title, description, nightly rate, guest capacity, amenities, host name, check-in/out window, and house rules) auto-populate the listing form for manual review before publishing to MongoDB.",
    metadata: { topic: "hosting" },
  },
];

let lastSyncStamp = 0;

/**
 * Keeps the MongoDB RagDocument vector index synchronized with active Listings
 * and static GramaStay policy/FAQ documents without calling any paid APIs.
 */
async function syncRagKnowledgeBase(force = false) {
  const now = Date.now();
  if (!force && now - lastSyncStamp < 15000) {
    return;
  }

  const listings = await Listing.find({ isAvailable: true }).lean();
  const operations = [];

  for (const doc of DOMAIN_KNOWLEDGE_DOCS) {
    const fullText = `${doc.title}. ${doc.content}`;
    operations.push({
      updateOne: {
        filter: { docId: doc.docId },
        update: {
          $set: {
            ...doc,
            tokens: [...new Set(normalizeAndTokenize(fullText))],
            embedding: embedText(fullText),
            sourceUpdatedAt: new Date(),
          },
        },
        upsert: true,
      },
    });
  }

  for (const l of listings) {
    const content = [
      `${l.title} is a ${l.propertyType || "homestay"} located in ${l.location}${l.state ? `, ${l.state}` : ""}, ${l.country || "India"}.`,
      `Nightly price is ₹${Number(l.price).toLocaleString("en-IN")} per night for up to ${l.maxGuests || 2} guests (${l.bedrooms || 1} bedrooms).`,
      l.rating ? `Guest rating is ${l.rating}/5 across ${l.reviewCount || 0} reviews.` : "",
      Array.isArray(l.amenities) && l.amenities.length
        ? `Amenities include ${l.amenities.join(", ")}.`
        : "",
      Array.isArray(l.houseRules) && l.houseRules.length
        ? `House rules: ${l.houseRules.join("; ")}.`
        : "",
      l.hostName ? `Hosted by ${l.hostName}.` : "",
      l.availableFrom && l.availableTo
        ? `Available from ${l.availableFrom} to ${l.availableTo}.`
        : "",
      l.description || "",
    ]
      .filter(Boolean)
      .join(" ");

    const docId = `listing:${String(l._id)}`;
    operations.push({
      updateOne: {
        filter: { docId },
        update: {
          $set: {
            docId,
            sourceType: "listing",
            refId: l._id,
            title: l.title,
            location: l.location,
            url: `/listings/${String(l._id)}`,
            content,
            metadata: {
              price: l.price,
              maxGuests: l.maxGuests,
              propertyType: l.propertyType,
              amenities: l.amenities || [],
              rating: l.rating || null,
            },
            tokens: [...new Set(normalizeAndTokenize(`${l.title} ${l.location} ${content}`))],
            embedding: embedText(`${l.title} ${l.location} ${content}`),
            sourceUpdatedAt: l.updatedAt || new Date(),
          },
        },
        upsert: true,
      },
    });
  }

  if (operations.length > 0) {
    await RagDocument.bulkWrite(operations, { ordered: false });
  }
  lastSyncStamp = now;
}

/**
 * Hybrid vector + lexical retrieval over MongoDB RagDocument embeddings.
 */
async function retrieveKnowledge(query, { topK = 4, location = null } = {}) {
  await syncRagKnowledgeBase();

  const docs = await RagDocument.find({}).lean();
  const qVec = embedText(query);
  const qTokens = new Set(normalizeAndTokenize(query));
  const locLower = location ? String(location).trim().toLowerCase() : null;

  const scored = docs
    .map((doc) => {
      const vecScore = cosineSimilarity(qVec, doc.embedding || []);
      const docTokenSet = new Set(doc.tokens || []);
      let overlap = 0;
      for (const tok of qTokens) {
        if (docTokenSet.has(tok)) overlap++;
      }
      const lexicalScore = qTokens.size > 0 ? overlap / qTokens.size : 0;
      const locBoost =
        locLower && (doc.location || "").toLowerCase().includes(locLower)
          ? 0.12
          : 0;
      const combinedScore = Number(
        (vecScore * 0.65 + lexicalScore * 0.35 + locBoost).toFixed(4)
      );

      return {
        docId: doc.docId,
        sourceType: doc.sourceType,
        refId: doc.refId ? String(doc.refId) : null,
        title: doc.title,
        location: doc.location,
        url: doc.url,
        content: doc.content,
        metadata: doc.metadata || {},
        vectorScore: Number(vecScore.toFixed(4)),
        lexicalScore: Number(lexicalScore.toFixed(4)),
        score: combinedScore,
      };
    })
    .filter((d) => d.score > 0.08)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  if (scored.length === 0) {
    return {
      answer:
        "I couldn't find a specific policy or property snippet matching that exact question. Try asking about cancellation policy, payment methods, check-in rules, or specific stay amenities.",
      sources: [],
      topScore: 0,
    };
  }

  const primary = scored[0];
  const supporting = scored.slice(1, 3);
  const answerLines = [
    `${primary.title}: ${primary.content}`,
    ...supporting.map((s) => `Also relevant — ${s.title}: ${s.content}`),
  ];

  return {
    answer: answerLines.join("\n\n"),
    sources: scored,
    topScore: primary.score,
  };
}

module.exports = {
  syncRagKnowledgeBase,
  retrieveKnowledge,
  DOMAIN_KNOWLEDGE_DOCS,
};
