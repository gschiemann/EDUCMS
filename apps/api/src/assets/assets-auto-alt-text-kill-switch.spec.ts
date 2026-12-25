/**
 * Automatic alt text on upload has a subtractive kill switch:
 * AI_AUTO_ALT_TEXT_DISABLED=1|true|yes stops the background vendor call.
 * Unset keeps today's behaviour (the image is described automatically).
 */
import { AssetsController } from './assets.controller';
import { isAutoAltTextDisabled } from '../ai/ai-alt-text.service';

function makeController() {
  const generateImageAltText = jest.fn(async () => null);
  const controller = new AssetsController(
    { client: { asset: { update: jest.fn() } } } as any,
    {} as any,
    {} as any,
    {} as any,
    { generateImageAltText } as any,
    { kickOff: jest.fn() } as any,
  );
  return { controller, generateImageAltText };
}

const args = {
  assetId: 'asset-1',
  tenantId: 'tenant-1',
  userId: 'user-1',
  imageBuffer: Buffer.from('x'),
  mimeType: 'image/png',
  originalName: 'photo.png',
};

describe('automatic alt text kill switch', () => {
  const saved = process.env.AI_AUTO_ALT_TEXT_DISABLED;
  afterEach(() => {
    if (saved === undefined) delete process.env.AI_AUTO_ALT_TEXT_DISABLED;
    else process.env.AI_AUTO_ALT_TEXT_DISABLED = saved;
  });

  it('unset: an uploaded image is described automatically (today\'s behaviour)', () => {
    delete process.env.AI_AUTO_ALT_TEXT_DISABLED;
    const { controller, generateImageAltText } = makeController();
    (controller as any).kickOffAltTextGeneration(args);
    expect(generateImageAltText).toHaveBeenCalledTimes(1);
  });

  it.each(['1', 'true', 'yes', 'TRUE'])('AI_AUTO_ALT_TEXT_DISABLED=%s sends nothing to the vendor', (v) => {
    process.env.AI_AUTO_ALT_TEXT_DISABLED = v;
    const { controller, generateImageAltText } = makeController();
    (controller as any).kickOffAltTextGeneration(args);
    expect(generateImageAltText).not.toHaveBeenCalled();
  });

  it.each(['', '0', 'false', 'no'])('AI_AUTO_ALT_TEXT_DISABLED=%p leaves it on', (v) => {
    expect(isAutoAltTextDisabled({ AI_AUTO_ALT_TEXT_DISABLED: v } as any)).toBe(false);
  });
});
