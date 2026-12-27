import { randomBytes, scrypt as _scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';

const scrypt = promisify(_scrypt);
export async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(password, salt, 64)).toString('hex')}`;
}
export async function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await scrypt(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}
export const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });
export const sign = (user, secret) => jwt.sign({ sub: String(user.id) }, secret, { algorithm: 'HS256', expiresIn: '7d' });

/** The role is read from the database on every request, never trusted from the client. */
export function requireAuth(db, secret, role) {
  return async (req, res, next) => {
    let id;
    try { id = Number(jwt.verify(req.get('authorization')?.replace(/^Bearer /i, '') ?? '', secret, { algorithms: ['HS256'] }).sub); } catch { return res.status(401).json({ error: 'Log in to continue' }); }
    const [user] = await db.query('SELECT * FROM users WHERE id=$1', [id]);
    if (!user) return res.status(401).json({ error: 'Log in to continue' });
    if (role && user.role !== role) return res.status(403).json({ error: 'Admins only' });
    req.user = user;
    next();
  };
}
