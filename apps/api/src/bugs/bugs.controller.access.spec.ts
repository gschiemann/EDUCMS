import { ForbiddenException, HttpException } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { AppRole } from '@cms/database';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RbacGuard } from '../auth/rbac.guard';
import { BugsController } from './bugs.controller';

/**
 * WHO MAY DO WHAT with a problem report (docs/spec/RBAC_MATRIX.md): the three
 * admin roles file one; reading one or deciding on it is the platform owner's.
 * The routes are read from the controller itself, so a route added later is
 * held to the same rule until someone decides otherwise here.
 */
const FILING = 'create';
const proto = BugsController.prototype as unknown as Record<string, (...args: any[]) => any>;
const ROUTES = Object.getOwnPropertyNames(proto).filter(
  (name) => name !== 'constructor' && Reflect.getMetadata(PATH_METADATA, proto[name]) !== undefined,
);

function allowed(name: string, role: AppRole, method: string): boolean {
  const context: any = {
    getHandler: () => proto[name],
    getClass: () => BugsController,
    switchToHttp: () => ({
      getRequest: () => ({ method, user: { id: 'u', role, tenantId: 't' }, params: {}, query: {}, body: {} }),
    }),
  };
  try {
    return new RbacGuard(new Reflector()).canActivate(context);
  } catch (e) {
    expect(e).toBeInstanceOf(ForbiddenException);
    return false;
  }
}

describe('BugsController roles', () => {
  it('lists the routes this file is about', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, BugsController)).toEqual([JwtAuthGuard, RbacGuard]);
    expect(ROUTES.sort()).toEqual(['approve', 'close', 'create', 'detail', 'iterate', 'list', 'manualAnalysis', 'reject', 'reopen']);
    for (const name of ROUTES) expect(Reflect.getMetadata(METHOD_METADATA, proto[name])).toBeDefined();
  });

  it('filing a report is open to the three admin roles', () => {
    expect(allowed(FILING, AppRole.SUPER_ADMIN, 'POST')).toBe(true);
    expect(allowed(FILING, AppRole.DISTRICT_ADMIN, 'POST')).toBe(true);
    expect(allowed(FILING, AppRole.SCHOOL_ADMIN, 'POST')).toBe(true);
    expect(allowed(FILING, AppRole.CONTRIBUTOR, 'POST')).toBe(false);
    expect(allowed(FILING, AppRole.RESTRICTED_VIEWER, 'POST')).toBe(false);
  });

  it.each(ROUTES.filter((name) => name !== FILING))('%s is for a SUPER_ADMIN only', (name) => {
    for (const method of ['GET', 'POST']) {
      expect(allowed(name, AppRole.SUPER_ADMIN, method)).toBe(true);
      for (const role of [AppRole.DISTRICT_ADMIN, AppRole.SCHOOL_ADMIN, AppRole.CONTRIBUTOR, AppRole.RESTRICTED_VIEWER]) {
        expect({ name, role, method, allowed: allowed(name, role, method) }).toEqual({ name, role, method, allowed: false });
      }
    }
  });

  it('the handlers hold the same rule: an administrator of the report\'s own location is refused before the row is read', async () => {
    const findUnique = jest.fn(async () => ({ id: 'bug-1', tenantId: 't', status: 'PROPOSED' }));
    const controller = new BugsController({ client: { bug: { findUnique } } } as any, {} as any, {} as any, {} as any, {} as any);
    const req = { user: { id: 'u', role: AppRole.SCHOOL_ADMIN, tenantId: 't' } };
    const calls = [
      () => controller.detail(req, 'bug-1'),
      () => controller.approve(req, 'bug-1', {}),
      () => controller.reject(req, 'bug-1', { reason: 'x' }),
      () => controller.close(req, 'bug-1', { note: 'x' }),
      () => controller.reopen(req, 'bug-1'),
      () => controller.iterate(req, 'bug-1', { notes: 'x' }),
      () => controller.manualAnalysis(req, 'bug-1', { analysis: {} as any }),
    ];
    for (const call of calls) {
      const error = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(403);
    }
    expect(findUnique).not.toHaveBeenCalled();
  });
});
