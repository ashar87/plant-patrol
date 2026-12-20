import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createRemoteJWKSet, jwtVerify } from "jose";

// ─── Firebase ID token check ─────────────────────────────────────────────────
// Kept inline on purpose: Vercel functions can't import local modules at
// runtime, so this block is duplicated in every api/ function that needs auth.
// Verifies the token the client sends as `Authorization: Bearer <idToken>`
// against Google's public keys. No service account is needed.
const FIREBASE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"),
);

async function requireUser(req: VercelRequest, res: VercelResponse): Promise<string | null> {
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID;
  if (!projectId) {
    console.error("auth error: FIREBASE_PROJECT_ID is not set");
    res.status(500).json({ error: "Server auth is not configured." });
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || "");
  if (!match) {
    res.status(401).json({ error: "Sign in required." });
    return null;
  }
  try {
    const { payload } = await jwtVerify(match[1], FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      algorithms: ["RS256"],
    });
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.sub !== "string" || !payload.sub) throw new Error("missing sub");
    if (typeof payload.auth_time === "number" && payload.auth_time > nowSec + 60) throw new Error("bad auth_time");
    return payload.sub;
  } catch {
    res.status(401).json({ error: "Invalid or expired sign-in. Please sign in again." });
    return null;
  }
}

const GEMINI_URL = (key: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${key}`;

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    isPlant: { type: "BOOLEAN" },
    species: { type: "STRING" },
    commonName: { type: "STRING" },
    confidence: { type: "NUMBER" },
    location: { type: "STRING", enum: ["indoor", "outdoor"] },
    health: {
      type: "OBJECT",
      properties: {
        status: { type: "STRING", enum: ["healthy", "warning", "critical"] },
        assessment: { type: "STRING" },
        issues: { type: "ARRAY", items: { type: "STRING" } },
      },
      required: ["status", "assessment", "issues"],
    },
    careSuggestions: {
      type: "OBJECT",
      properties: {
        watering: {
          type: "OBJECT",
          properties: { frequency: { type: "STRING" } },
          required: ["frequency"],
        },
        sunlight: { type: "STRING" },
        fertilizer: {
          type: "OBJECT",
          properties: {
            instructions: { type: "STRING" },
            frequencyDays: { type: "INTEGER" },
            activeMonths: { type: "ARRAY", items: { type: "INTEGER" } },
          },
          required: ["instructions", "frequencyDays", "activeMonths"],
        },
        pruning: {
          type: "OBJECT",
          properties: {
            instructions: { type: "STRING" },
            frequencyDays: { type: "INTEGER" },
            activeMonths: { type: "ARRAY", items: { type: "INTEGER" } },
          },
          required: ["instructions", "frequencyDays", "activeMonths"],
        },
      },
      required: ["watering", "sunlight", "fertilizer", "pruning"],
    },
  },
  required: ["isPlant", "species", "commonName", "confidence", "location", "health", "careSuggestions"],
};

const isTransient = (error: unknown) => {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.includes("503") || msg.includes("429") || msg.includes("quota") || msg.includes("UNAVAILABLE");
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!(await requireUser(req, res))) return;

  const { image } = req.body as { image?: string };
  if (!image) return res.status(400).json({ error: "Missing image" });

  const mimeMatch = image.match(/^data:([^;]+);base64,/);
  const mimeType = mimeMatch?.[1] ?? "image/jpeg";
  const imageData = image.split(",")[1] || image;
  const key = process.env.GEMINI_API_KEY || "";
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(GEMINI_URL(key), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [
            { inline_data: { mime_type: mimeType, data: imageData } },
            { text: "Identify this plant, assess its health, and predict whether it is typically an indoor or outdoor plant. For fertilizer and pruning, provide instructions, frequency in days, and active months (1-12, Northern Hemisphere)." },
          ]}],
          generationConfig: { responseMimeType: "application/json", responseSchema: RESPONSE_SCHEMA },
          systemInstruction: { parts: [{ text: "You are an expert botanist. Always return valid JSON. If the image does not show a plant, set isPlant to false, species to 'Unknown', commonName to 'Unknown', confidence to 0, and health.status to 'healthy' with an empty issues array." }] },
        }),
      });

      const data = await response.json() as any;
      if (!response.ok) throw new Error(data?.error?.message || `Gemini error ${response.status}`);
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error("AI returned an empty response.");
      return res.json(JSON.parse(text));
    } catch (error) {
      if (isTransient(error) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      const msg = error instanceof Error ? error.message : String(error);
      console.error("identify error:", msg);
      return res.status(isTransient(error) ? 503 : 500).json({
        error: isTransient(error) ? "AI service is busy. Please try again." : `Plant identification failed: ${msg}`,
      });
    }
  }

  return res.status(503).json({ error: "AI service is busy. Please try again." });
}
