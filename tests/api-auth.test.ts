// @vitest-environment node
/**
 * Auth tests for the Vercel functions in api/. (Kept outside api/ because
 * Vercel deploys every file in that folder as a function.)
 *
 * Every Gemini-backed function must reject a request unless it carries a valid
 * Firebase ID token. Google's real signing keys are swapped for a local key
 * pair, so these tests sign their own tokens and never touch the network.
 */

import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { SignJWT } from 'jose';
import type { VercelRequest, VercelResponse } from '@vercel/node';

const PROJECT_ID = 'plant-patrol-test';

vi.mock('jose', async (importOriginal) => {
  const jose = await importOriginal<typeof import('jose')>();
  const { publicKey, privateKey } = await jose.generateKeyPair('RS256', { extractable: true });
  const { privateKey: strangerKey } = await jose.generateKeyPair('RS256');
  const jwk = { ...(await jose.exportJWK(publicKey)), kid: 'test-key', alg: 'RS256' };
  (globalThis as any).__jwtKeys = { privateKey, strangerKey };
  return {
    ...jose,
    createRemoteJWKSet: () => jose.createLocalJWKSet({ keys: [jwk] }),
  };
});

process.env.FIREBASE_PROJECT_ID = PROJECT_ID;

const { default: identify } = await import('../api/identify');
const { default: reanalyze } = await import('../api/reanalyze');
const { default: growth } = await import('../api/growth');
const { privateKey, strangerKey } = (globalThis as any).__jwtKeys;

// ─── Helpers ──────────────────────────────────────────────────────────────────

const IMAGE = 'data:image/jpeg;base64,/9j/fake';
const GEMINI_RESULT = { isPlant: true, commonName: 'Rose', species: 'Rosa', status: 'ok' };

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

const geminiOk = () =>
  Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve({ candidates: [{ content: { parts: [{ text: JSON.stringify(GEMINI_RESULT) }] } }] }),
  } as Response);

type TokenOptions = {
  sub?: string;
  aud?: string;
  iss?: string;
  expiresIn?: string | number;
  key?: CryptoKey;
};

const nowSec = () => Math.floor(Date.now() / 1000);

const makeToken = async ({
  sub = 'user-123',
  aud = PROJECT_ID,
  iss = `https://securetoken.google.com/${PROJECT_ID}`,
  expiresIn = '1h',
  key = privateKey,
}: TokenOptions = {}) => {
  let jwt = new SignJWT({ auth_time: nowSec() - 10 })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer(iss)
    .setAudience(aud)
    .setIssuedAt(nowSec() - 10)
    .setExpirationTime(expiresIn);
  if (sub) jwt = jwt.setSubject(sub);
  return jwt.sign(key);
};

const makeRes = () => {
  const res: any = { statusCode: 200, body: undefined };
  res.status = vi.fn((code: number) => { res.statusCode = code; return res; });
  res.json = vi.fn((body: unknown) => { res.body = body; return res; });
  return res as VercelResponse & { statusCode: number; body: any };
};

const call = async (
  handler: (req: VercelRequest, res: VercelResponse) => unknown,
  body: object,
  authorization?: string,
) => {
  const req = { method: 'POST', headers: authorization ? { authorization } : {}, body } as unknown as VercelRequest;
  const res = makeRes();
  await handler(req, res);
  return res;
};

const handlers = [
  ['identify', identify, { image: IMAGE }],
  ['reanalyze', reanalyze, { image: IMAGE, commonName: 'Rose', species: 'Rosa' }],
  ['growth', growth, { newImage: IMAGE, pastImages: [] }],
] as const;

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockImplementation(geminiOk);
  process.env.FIREBASE_PROJECT_ID = PROJECT_ID;
});

afterAll(() => {
  delete process.env.FIREBASE_PROJECT_ID;
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe.each(handlers)('api/%s auth', (_name, handler, body) => {
  it('accepts a valid Firebase ID token and calls Gemini', async () => {
    const res = await call(handler, body, `Bearer ${await makeToken()}`);
    expect(res.statusCode).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('rejects a request with no Authorization header', async () => {
    const res = await call(handler, body);
    expect(res.statusCode).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('rejects a header that is not a Bearer token', async () => {
    const res = await call(handler, body, `Basic ${await makeToken()}`);
    expect(res.statusCode).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('rejects a malformed token', async () => {
    const res = await call(handler, body, 'Bearer not-a-jwt');
    expect(res.statusCode).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('rejects an expired token', async () => {
    const res = await call(handler, body, `Bearer ${await makeToken({ expiresIn: nowSec() - 60 })}`);
    expect(res.statusCode).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('rejects a token for another Firebase project', async () => {
    const res = await call(handler, body, `Bearer ${await makeToken({ aud: 'someone-elses-project' })}`);
    expect(res.statusCode).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('rejects a token from the wrong issuer', async () => {
    const res = await call(handler, body, `Bearer ${await makeToken({ iss: 'https://evil.example.com' })}`);
    expect(res.statusCode).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('rejects a token signed with an unknown key', async () => {
    const res = await call(handler, body, `Bearer ${await makeToken({ key: strangerKey })}`);
    expect(res.statusCode).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('rejects a token with no subject (uid)', async () => {
    const res = await call(handler, body, `Bearer ${await makeToken({ sub: '' })}`);
    expect(res.statusCode).toBe(401);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('fails closed with 500 when the Firebase project ID is not configured', async () => {
    delete process.env.FIREBASE_PROJECT_ID;
    delete process.env.VITE_FIREBASE_PROJECT_ID;
    const res = await call(handler, body, `Bearer ${await makeToken()}`);
    expect(res.statusCode).toBe(500);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('checks the method before auth (405 for GET)', async () => {
    const req = { method: 'GET', headers: {}, body } as unknown as VercelRequest;
    const res = makeRes();
    await handler(req, res);
    expect(res.statusCode).toBe(405);
  });
});
