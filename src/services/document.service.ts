import { prisma } from '../lib/prisma';
import { NotFoundError } from '../lib/errors';
import { appEvents } from '../lib/events';
import { DOC_EVENTS } from '../events/document.events';
import { getUserPermissions } from './rbac.service';
import { cacheGet, cacheSet, CACHE_TTL } from '../lib/cache';
import { logger } from '../lib/logger';


export interface ListDocumentsOptions {
  page: number;
  limit: number;
  status?: string;
  search?: string;
  sortBy?: 'createdAt' | 'title' | 'chunkCount';
  sortOrder?: 'asc' | 'desc';
}

export async function listDocuments(
  userId: string,
  options: ListDocumentsOptions
) {
  const {
    page,
    limit,
    status,
    search,
    sortBy = 'createdAt',
    sortOrder = 'desc',
  } = options;

  const where: any = {
    userId,
    deletedAt: null,
  };

  if (status) {
    where.status = status;
  }

  if (search) {
    where.OR = [
      { title: { contains: search, mode: 'insensitive' } },
      { description: { contains: search, mode: 'insensitive' } },
    ];
  }

  const [documents, total] = await Promise.all([
    prisma.document.findMany({
      where,
      orderBy: { [sortBy]: sortOrder },
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true,
        title: true,
        description: true,
        filename: true,
        status: true,
        chunkCount: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.document.count({ where }),
  ]);

  return {
    data: documents,
    meta: { page, limit, total },
  };
}

export async function getDocument(documentId: string, userId: string) {
  const cacheKey = `doc:${documentId}`;

  // 1. Check Redis cache first
  let doc = await cacheGet<any>(cacheKey);

 if (doc) {
  logger.debug('Cache HIT', { cacheKey, documentId, userId });
} else {
  logger.debug('Cache MISS — querying database', { cacheKey, documentId, userId });
    doc = await prisma.document.findFirst({
      where: {
        id: documentId,
        deletedAt: null,
      },
    });

    if (!doc) {
      throw new NotFoundError('Document not found');
    }

    await cacheSet(cacheKey, doc, CACHE_TTL.DOCUMENT);
  }

  // 2. Enforce ownership / admin access on both hit and miss
  if (doc.userId !== userId) {
    const permissions = await getUserPermissions(userId);
    if (!permissions.has('users:manage')) {
      throw new NotFoundError('Document not found');
    }
  }

  return doc;
}

export async function createDocument(
  userId: string,
  data: {
    title: string;
    description?: string;
    filename: string;
    fileSizeBytes?: number;
    mimeType?: string;
  }
) {
  const doc = await prisma.document.create({
    data: {
      userId,
      title: data.title,
      description: data.description,
      filename: data.filename,
      fileSizeBytes: data.fileSizeBytes ?? 0,
      mimeType: data.mimeType,
      status: 'pending',
    },
  });

  appEvents.emit(DOC_EVENTS.CREATED, {
    userId,
    documentId: doc.id,
    title: doc.title,
    fileSizeBytes: doc.fileSizeBytes,
  });

  return doc;
}

export async function deleteDocument(documentId: string, userId: string) {
  const doc = await prisma.document.findUnique({
    where: { id: documentId },
  });

  if (!doc || doc.deletedAt) {
    throw new NotFoundError('Document not found');
  }

  if (doc.userId !== userId) {
    throw new NotFoundError('Document not found');
  }

  appEvents.emit(DOC_EVENTS.DELETED, {
    deletedBy: userId,
    documentId: doc.id,
    title: doc.title,
  });

  return prisma.document.update({
    where: { id: documentId },
    data: {
      deletedAt: new Date(),
      deletedBy: userId,
    },
  });
}