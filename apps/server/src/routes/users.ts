import type { FastifyInstance } from 'fastify';
import {
  CreateUserRequestSchema,
  SSE_EVENTS,
  UpdateUserRequestSchema,
  UserListResponseSchema,
  UserSchema,
} from '@nsc/contracts';
import { hashPassword } from '../auth/passwords.ts';
import { AppError } from '../errors.ts';
import { noContent, parse, reply, requireAdmin } from '../http-helpers.ts';
import type { Services } from '../services.ts';

const notFound = () => new AppError(404, 'not_found', 'User not found');

/**
 * User management, for administrators only. There is always at least one administrator
 * (enforced in UserRepository). Administrators cannot delete themselves or change their own
 * role, so they cannot lock themselves out by accident; their own password is changed under
 * Security, which asks for the current one.
 */
export async function userRoutes(app: FastifyInstance, { s }: { s: Services }) {
  const signOutEverywhere = (userId: string) => {
    for (const hash of s.sessions.deleteForUser(userId)) s.broadcaster.closeSession(hash);
  };

  app.get('/api/v1/users', async (req) => {
    requireAdmin(req, { csrf: false });
    return reply(UserListResponseSchema, { users: s.users.listAll() });
  });

  app.post('/api/v1/users', async (req) => {
    const { user: admin } = requireAdmin(req);
    const body = parse(CreateUserRequestSchema, req.body);
    if (s.users.findByUsername(body.username)) {
      throw new AppError(409, 'username_taken', 'This username is already in use', [
        { path: 'username', message: 'Already in use' },
      ]);
    }
    const created = s.users.create(body.username, await hashPassword(body.password), body.role);
    req.log.info(
      { by: admin.username, username: created.username, role: created.role },
      'user created',
    );
    return reply(UserSchema, s.users.getDto(created.id)!);
  });

  app.patch('/api/v1/users/:id', async (req) => {
    const { user: admin } = requireAdmin(req);
    const { id } = req.params as { id: string };
    const body = parse(UpdateUserRequestSchema, req.body);
    const target = s.users.findById(id);
    if (!target) throw notFound();
    const self = target.id === admin.id;
    if (self && body.role !== undefined && body.role !== target.role) {
      throw new AppError(400, 'own_role', 'You cannot change your own role', [
        { path: 'role', message: 'Ask another administrator' },
      ]);
    }
    if (self && body.password !== undefined) {
      throw new AppError(400, 'own_password', 'Change your own password under Security', [
        { path: 'password', message: 'Use Security → Password' },
      ]);
    }
    const updated = s.users.update(id, {
      username: body.username,
      role: body.role,
      ...(body.password !== undefined ? { passwordHash: await hashPassword(body.password) } : {}),
    });
    if (!updated) throw notFound();
    if (body.password !== undefined) signOutEverywhere(id);
    else if (updated.role !== target.role || updated.username !== target.username) {
      // Open apps of that user reload their session, so menus match the new role at once.
      s.broadcaster.sendToUser(id, SSE_EVENTS.resyncRequired, { reason: 'session_changed' });
    }
    req.log.info(
      {
        by: admin.username,
        username: updated.username,
        role: updated.role,
        passwordReset: body.password !== undefined,
      },
      'user updated',
    );
    return reply(UserSchema, updated);
  });

  app.delete('/api/v1/users/:id', async (req, res) => {
    const { user: admin } = requireAdmin(req);
    const { id } = req.params as { id: string };
    if (id === admin.id) {
      throw new AppError(400, 'own_account', 'You cannot delete your own account');
    }
    const target = s.users.findById(id);
    // Sessions, passkeys, device tokens and preferences go with it (foreign keys cascade).
    if (!s.users.delete(id)) throw notFound();
    s.broadcaster.closeUser(id);
    req.log.info({ by: admin.username, username: target?.username }, 'user deleted');
    return noContent(res);
  });
}
