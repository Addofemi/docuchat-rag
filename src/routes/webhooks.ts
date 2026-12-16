import { Router } from 'express';
import { verifyWebhookSignature } from '../middleware/verifyWebhook';
import { prisma } from '../lib/prisma';

const router = Router();

router.post(
  '/example',
  verifyWebhookSignature(
    process.env.EXAMPLE_WEBHOOK_SECRET || '',
    'X-Webhook-Signature'
  ),
  async (req, res) => {
    const event = JSON.parse((req as any).rawBody.toString());

    // 1. Idempotency check
    const existing = await prisma.webhookEvent.findUnique({
      where: { id: event.id },
    });

    if (existing?.processedAt) {
      return res.status(200).json({ received: true, duplicate: true });
    }

    // 2. Record receipt before processing
    await prisma.webhookEvent.upsert({
      where: { id: event.id },
      update: {},
      create: {
        id: event.id,
        provider: 'example',
        eventType: event.type,
        payload: JSON.stringify(event),
      },
    });

    // 3. Acknowledge immediately
    res.status(202).json({ received: true });

    // 4. Process asynchronously and mark processedAt only on success
    try {
      await processWebhookEvent(event);
      await prisma.webhookEvent.update({
        where: { id: event.id },
        data: { processedAt: new Date() },
      });
    } catch (error) {
      console.error(`Webhook ${event.id} processing failed:`, error);
    }
  }
);

async function processWebhookEvent(event: any) {
  switch (event.type) {
    case 'document.imported':
      console.log(`Imported document webhook received:`, event.data);
      break;
    default:
      console.log(`Unhandled webhook event type: ${event.type}`);
  }
}

export default router;