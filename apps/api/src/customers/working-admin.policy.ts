import { AppRole, Prisma } from '@cms/database';

/**
 * HAS THIS CUSTOMER BEEN TAKEN OVER BY ITS OWN PEOPLE?
 *
 * True once the organisation has a working administrator: a DISTRICT_ADMIN of
 * the organisation itself who is ACTIVE, not removed, and has finished setting
 * up their own sign-in. Until then nobody at the customer could approve support
 * access, so the owner console may provision the organisation (first link,
 * branding, locations, invitations) without it. From then on every one of those
 * actions needs support access like any other.
 *
 * `organisationId` is the top-level organisation, never a location inside it.
 * A failed read throws: "nobody has claimed it" is never assumed.
 */
export async function hasWorkingAdmin(
  client: Pick<Prisma.TransactionClient, 'user'>,
  organisationId: string,
): Promise<boolean> {
  const admin = await client.user.findFirst({
    where: {
      tenantId: organisationId,
      role: AppRole.DISTRICT_ADMIN,
      deletedAt: null,
      mustSetupCredentials: false,
      status: 'ACTIVE',
    },
    select: { id: true },
  });
  return !!admin;
}
