import 'dotenv/config';
import { prisma } from '../src/lib/prisma';
import { hashPassword } from '../src/lib/password';

async function seedRBAC() {
  // Define permissions
  const permissionDefs = [
    { name: 'documents:create', resource: 'documents', action: 'create',
      description: 'Upload documents' },
    { name: 'documents:read', resource: 'documents', action: 'read',
      description: 'View documents' },
    { name: 'documents:update', resource: 'documents', action: 'update',
      description: 'Edit document metadata' },
    { name: 'documents:delete', resource: 'documents', action: 'delete',
      description: 'Delete documents' },
    { name: 'conversations:create', resource: 'conversations', action: 'create',
      description: 'Start conversations' },
    { name: 'conversations:read', resource: 'conversations', action: 'read',
      description: 'View conversations' },
    { name: 'users:read', resource: 'users', action: 'read',
      description: 'View user list' },
    { name: 'users:manage', resource: 'users', action: 'manage',
      description: 'Manage user accounts' },
    { name: 'roles:manage', resource: 'roles', action: 'manage',
      description: 'Manage roles and permissions' },
  ];

  // Upsert all permissions
  const permissions: Record<string, any> = {};
  for (const perm of permissionDefs) {
    permissions[perm.name] = await prisma.permission.upsert({
      where: { name: perm.name },
      update: {},
      create: perm,
    });
  }

  // Define roles with their permissions
  const roleDefs = [
    {
      name: 'admin',
      description: 'Full system access',
      permissions: Object.keys(permissions), // All permissions
    },
    {
      name: 'member',
      description: 'Standard user',
      isDefault: true,
      permissions: [
        'documents:create', 'documents:read', 'documents:update',
        'conversations:create', 'conversations:read',
      ],
    },
    {
      name: 'viewer',
      description: 'Read-only access',
      permissions: ['documents:read', 'conversations:read'],
    },
  ];

  for (const roleDef of roleDefs) {
    const role = await prisma.role.upsert({
      where: { name: roleDef.name },
      update: {},
      create: {
        name: roleDef.name,
        description: roleDef.description,
        isDefault: roleDef.isDefault ?? false,
      },
    });

    // Link permissions to role
    for (const permName of roleDef.permissions) {
      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: role.id,
            permissionId: permissions[permName].id,
          },
        },
        update: {},
        create: {
          roleId: role.id,
          permissionId: permissions[permName].id,
        },
      });
    }
  }

  console.log('RBAC seeded: 3 roles, 9 permissions');
}

// CHANGED: your project has no user seed from an earlier day, so this creates two
// (dev-only passwords, never use these in production)
async function seedUsers() {
  const adminRole = await prisma.role.findUnique({ where: { name: 'admin' } });
  const memberRole = await prisma.role.findUnique({ where: { name: 'member' } });
  if (!adminRole || !memberRole) throw new Error('Roles missing: run seedRBAC first');

  const users = [
    { email: 'admin@docuchat.dev', name: 'Admin', password: 'Admin123!', role: adminRole },
    { email: 'test@example.com', name: 'Test User', password: 'Test1234!', role: memberRole },
  ];

  for (const u of users) {
    const user = await prisma.user.upsert({
      where: { email: u.email },
      update: {},
      create: {
        email: u.email,
        name: u.name,
        passwordHash: await hashPassword(u.password),
      },
    });

    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: user.id, roleId: u.role.id } },
      update: {},
      create: { userId: user.id, roleId: u.role.id },
    });
  }

  console.log('Users seeded: admin (admin role), test user (member role)');
}

async function main() {
  await seedRBAC();
  await seedUsers();
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });