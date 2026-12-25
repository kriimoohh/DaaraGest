import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { cleQuota } from './quota';

describe('cleQuota', () => {
  let app: FastifyInstance;
  const appel = (cookies: Record<string, string>, ip = '10.0.0.1', headers = {}) =>
    app.inject({ url: '/', cookies, remoteAddress: ip, headers }).then(r => (r.statusCode === 200 ? r.body : r.statusCode));

  beforeAll(async () => {
    app = Fastify();
    await app.register(cookie);
    await app.register(jwt, { secret: 'secret-de-test-de-32-caracteres-mini' });
    await app.register(rateLimit, { max: 3, timeWindow: '1 minute', keyGenerator: cleQuota });
    app.get('/', async (req) => cleQuota(req));
    await app.ready();
  });
  afterAll(() => app.close());

  it('un cookie inventé, différent à chaque appel, reste limité par IP', async () => {
    const r = [];
    for (let i = 0; i < 4; i++) r.push(await appel(i % 2 ? { daaragest_token: `faux${i}` } : { daaragest_famille: `faux${i}` }));
    expect(r).toEqual(['ip:10.0.0.1', 'ip:10.0.0.1', 'ip:10.0.0.1', 429]);
    expect(await appel({}, '10.0.0.1', { authorization: 'Bearer faux' })).toBe(429);
  });

  it('chaque compte a son quota, quels que soient l\'IP et le jeton', async () => {
    const s = (p: object) => app.jwt.sign(p);
    expect(await appel({ daaragest_token: s({ id: 'a' }) }, '10.0.0.2')).toBe('u:personnel:a');
    expect(await appel({ daaragest_token: s({ id: 'a', tv: 1 }) }, '10.0.0.3')).toBe('u:personnel:a');
    expect(await appel({ daaragest_famille: s({ typ: 'famille', cf: 'f' }) }, '10.0.0.2')).toBe('u:famille:f');
    expect(await appel({ daaragest_eleve: s({ typ: 'eleve', ce: 'e' }) }, '10.0.0.2')).toBe('u:eleve:e');
  });

  it('un jeton expiré désigne toujours son compte, un jeton signé ailleurs non', async () => {
    const expire = app.jwt.sign({ id: 'b', iat: 1000, exp: 2000 });
    expect(await appel({ daaragest_token: expire }, '10.0.0.4')).toBe('u:personnel:b');
    expect(await appel({ daaragest_token: expire.slice(0, -4) + 'AAAA' }, '10.0.0.4')).toBe('ip:10.0.0.4');
  });
});
