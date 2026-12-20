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

const GROWTH_SCHEMA = {
  type: "OBJECT",
  properties: {
    status: { type: "STRING" },
    description: { type: "STRING" },
    growthDetected: { type: "BOOLEAN" },
    health: {
      type: "OBJECT",
      properties: {
        status: { type: "STRING", enum: ["healthy", "warning", "critical"] },
        assessment: { type: "STRING" },
        issues: { type: "ARRAY", items: { type: "STRING" } },
      },
      required: ["status", "assessment", "issues"],
    },
  },
  required: ["status", "description", "growthDetected", "health"],
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!(await requireUser(req, res))) return;

  const { newImage, pastImages } = req.body as { newImage?: string; pastImages?: string[] };
  if (!newImage) return res.status(400).json({ error: "Missing newImage" });

  const key = process.env.GEMINI_API_KEY || "";
  const imagesToCompare = [...(pastImages || []).slice(-3), newImage];

  const parts: object[] = imagesToCompare.flatMap((img: string, i: number) => {
    const mimeMatch = img.match(/^data:([^;]+);base64,/);
    const mimeType = mimeMatch?.[1] ?? "image/jpeg";
    return [
      { inline_data: { mime_type: mimeType, data: img.split(",")[1] || img } },
      { text: i === imagesToCompare.length - 1 ? "Current photo" : `Previous photo ${i + 1}` },
    ];
  });

  try {
    const response = await fetch(GEMINI_URL(key), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [...parts, { text: "Analyze growth progress comparing the current photo with previous photos, and also perform a detailed health assessment on the current photo (the latest one)." }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: GROWTH_SCHEMA },
        systemInstruction: { parts: [{ text: "You are an expert botanist specialized in plant growth and health analysis. Assess both the growth trajectory and the latest health condition. If you notice health issues, describe them in the health section." }] },
      }),
    });

    const data = await response.json() as any;
    if (!response.ok) throw new Error(data?.error?.message || `Gemini error ${response.status}`);
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("AI returned an empty response.");
    return res.json(JSON.parse(text));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error("growth error:", msg);
    return res.status(500).json({ error: `Growth analysis failed: ${msg}` });
  }
}
