/**
 * One file, two reviewers (2026-12-26). The one with the older list pressed
 * "Reject" on a file that had been approved in the meantime, and it left the
 * screens. A decision counts only while the file still waits.
 */
import 'reflect-metadata';
import { AssetsController } from './assets.controller';

const req = { user: { id: 'nora', tenantId: 't1', email: 'nora@riverside-grill.example' } };

function make(status: string) {
  const file: any = { id: 'a1', tenantId: 't1', originalName: 'Menu.jpg', uploadedByUserId: 'leo', status };
  const audit = jest.fn(async (_row: any) => ({}));
  const read = async () => ({ ...file });
  const client = {
    asset: {
      findFirst: read,
      findUnique: read,
      updateMany: async ({ where, data }: any) => {
        if (where.status !== undefined && where.status !== file.status) return { count: 0 };
        Object.assign(file, data);
        return { count: 1 };
      },
    },
    auditLog: { create: audit },
  };
  const controller: any = new AssetsController({ client } as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  controller.notifyUploaderOfDecision = jest.fn();
  return { controller, file, audit };
}

it.each([['approve', 'ARCHIVED'], ['reject', 'PUBLISHED']])(
  '%s on a file that was decided the other way meanwhile (%s): 409, it stays as decided, nobody is told', async (press, decided) => {
    const { controller, file, audit } = make(decided);
    await expect(controller[press](req, 'a1', {})).rejects.toMatchObject({ status: 409, response: { code: 'ASSET_NOT_PENDING' } });
    expect(file.status).toBe(decided);
    expect(audit).not.toHaveBeenCalled();
    expect(controller.notifyUploaderOfDecision).not.toHaveBeenCalled();
  });

it.each([['approve', 'PUBLISHED'], ['reject', 'ARCHIVED']])('%s on one that waits: %s', async (press, after) => {
  const { controller, audit } = make('PENDING_APPROVAL');
  await expect(controller[press](req, 'a1', {})).resolves.toMatchObject({ status: after });
  expect(audit).toHaveBeenCalledTimes(1);
});
