// src/services/rbac.service.ts
import { prisma } from '../lib/prisma';

export async function getUserPermissions(
  userId: string
): Promise<Set<string>> {
// Cached
  const userRoles = await prisma.userRole.findMany({
    where: { userId },
    include: {
      role: {
        include: {
          permissions: {
            include: { permission: true },
          },
        },
      },
    },
  });

  const permissions = new Set<string>();
  // for (const ur of roles) {                  // original (lesson)
  for (const ur of userRoles) {                 // CHANGED: the variable above is userRoles
    // for (const rp of ur.permissions) {       // original (lesson)
    for (const rp of ur.role.permissions) {     // CHANGED: permissions sit under ur.role
      permissions.add(rp.permission.name);
    }
  }

  return permissions;
}