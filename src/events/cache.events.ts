import { appEvents } from '../lib/events';
import { cacheDel } from '../lib/cache';

appEvents.on('admin:role-assigned', async (data) => {
  try {
    await cacheDel(`permissions:${data.targetUserId}`);
    console.log(`Cache busted: permissions for ${data.targetUserId}`);
  } catch (error) {
    console.error('Failed to bust permissions cache:', error);
  }
});

appEvents.on('admin:role-revoked', async (data) => {
  try {
    await cacheDel(`permissions:${data.targetUserId}`);
    console.log(`Cache busted: permissions for ${data.targetUserId}`);
  } catch (error) {
    console.error('Failed to bust permissions cache:', error);
  }
});

appEvents.on('doc:deleted', async (data) => {
  try {
    await cacheDel(`doc:${data.documentId}`);
    console.log(`Cache busted: doc:${data.documentId}`);
  } catch (error) {
    console.error('Failed to bust document cache:', error);
  }
});

appEvents.on('doc:processed', async (data) => {
  try {
    await cacheDel(`doc:${data.documentId}`);
    console.log(`Cache busted after processing: doc:${data.documentId}`);
  } catch (error) {
    console.error('Failed to bust processed document cache:', error);
  }
});