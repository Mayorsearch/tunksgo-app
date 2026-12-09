import { AuthUser, Env } from '../types';
import { randomId } from '../crypto';
import { trackD1Read, trackD1Write } from '../costGuard';
import { json, parseJsonBody } from '../utils';

export async function handleSupportRoutes(
  req: Request,
  env: Env,
  path: string,
  user: AuthUser | null,
  cors: Record<string, string>
): Promise<Response | null> {
  if (!path.startsWith('/api/support')) return null;
  if (!user) return json({ error: 'Authentication required' }, 401, cors);

  if (path === '/api/support/tickets' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`
    )
      .bind(user.id)
      .all();
    trackD1Read(results?.length || 1);
    return json({ tickets: results || [] }, 200, cors);
  }

  if (path === '/api/support/tickets' && req.method === 'POST') {
    const body = await parseJsonBody<{
      user_mode?: string;
      ride_id?: string;
      category?: string;
      subject?: string;
      description?: string;
    }>(req);

    const userMode = body.user_mode === 'driver' ? 'driver' : 'passenger';
    const category = typeof body.category === 'string' ? body.category.trim() : '';
    const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';

    if (category.length < 2 || subject.length < 3 || description.length < 5) {
      return json({ error: 'Please fill in subject and description' }, 400, cors);
    }

    const id = randomId('tkt');
    await env.DB.prepare(
      `INSERT INTO support_tickets (id, user_id, user_mode, ride_id, category, subject, description, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open')`
    )
      .bind(id, user.id, userMode, body.ride_id || null, category, subject, description)
      .run();
    trackD1Write(1);

    const ticket = await env.DB.prepare(`SELECT * FROM support_tickets WHERE id = ?`)
      .bind(id)
      .first();
    trackD1Read(1);
    return json({ ticket }, 201, cors);
  }

  return null;
}

