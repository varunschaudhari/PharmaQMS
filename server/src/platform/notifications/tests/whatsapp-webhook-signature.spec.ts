import type { WhatsAppConfig } from '../config/whatsapp.config';
import type { WhatsAppDeliveryService } from '../whatsapp-delivery.service';
import { WhatsAppWebhookController } from '../whatsapp/whatsapp-webhook.controller';

describe('PLT-6-WA WhatsApp webhook signature', () => {
  const payload = { entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.1', status: 'delivered' }] } }] }] };

  function controllerWith(config: Partial<WhatsAppConfig>) {
    const deliveryService = { recordDeliveryStatus: jest.fn().mockResolvedValue(undefined) };
    const controller = new WhatsAppWebhookController(
      deliveryService as unknown as WhatsAppDeliveryService,
      { appSecret: null, transport: 'console', ...config } as WhatsAppConfig,
    );
    return { controller, deliveryService };
  }

  const unsigned = { headers: {}, body: payload, rawBody: Buffer.from(JSON.stringify(payload)) } as never;

  it('PLT-6-WA: with the real Meta transport and no app secret configured, unsigned callbacks are refused', async () => {
    const { controller, deliveryService } = controllerWith({ transport: 'meta', appSecret: null });
    expect(await controller.receive(unsigned)).toBe('ignored');
    expect(deliveryService.recordDeliveryStatus).not.toHaveBeenCalled();
  });

  it('PLT-6-WA: the console and file dev transports, which never receive real callbacks, still accept them without a secret', async () => {
    for (const transport of ['console', 'file'] as const) {
      const { controller, deliveryService } = controllerWith({ transport, appSecret: null });
      expect(await controller.receive(unsigned)).toBe('ok');
      expect(deliveryService.recordDeliveryStatus).toHaveBeenCalled();
    }
  });
});
