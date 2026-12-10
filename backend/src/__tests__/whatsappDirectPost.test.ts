import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  WhatsAppDirectPublisher,
  normalizeWhatsAppChannelId
} from '../services/directPost/publishers/whatsappPublisher';
import { directPostRegistry } from '../services/directPost/directPostRegistry';

test('WhatsAppDirectPublisher: normalizeWhatsAppChannelId appends @newsletter for bare IDs', () => {
  assert.equal(normalizeWhatsAppChannelId('120363123456789012'), '120363123456789012@newsletter');
  assert.equal(
    normalizeWhatsAppChannelId('120363123456789012@newsletter'),
    '120363123456789012@newsletter'
  );
  assert.equal(normalizeWhatsAppChannelId('123456@g.us'), '123456@g.us');
  assert.equal(normalizeWhatsAppChannelId(''), '');
});

test('WhatsAppDirectPublisher: registered in directPostRegistry alongside Telegram', () => {
  const platforms = directPostRegistry.getPlatformMetadata();
  const ids = platforms.map((p) => p.id);
  assert.ok(ids.includes('telegram'));
  assert.ok(ids.includes('whatsapp'));
});

test('WhatsAppDirectPublisher: reports unconfigured and fails cleanly when env vars missing', async () => {
  const prevUrl = process.env.WAHA_API_URL;
  const prevChannel = process.env.WHATSAPP_CHANNEL_ID;
  delete process.env.WAHA_API_URL;
  delete process.env.WHATSAPP_CHANNEL_ID;

  try {
    const pub = new WhatsAppDirectPublisher();
    assert.equal(pub.isConfigured(), false);
    const res = await pub.publish({ mediaType: 'text', description: 'Hello channel!' });
    assert.equal(res.status, 'FAILED');
    assert.match(res.error || '', /WAHA_API_URL|WHATSAPP_CHANNEL_ID/);
  } finally {
    if (prevUrl !== undefined) process.env.WAHA_API_URL = prevUrl;
    if (prevChannel !== undefined) process.env.WHATSAPP_CHANNEL_ID = prevChannel;
  }
});

test('WhatsAppDirectPublisher: sends text and photo to WAHA REST endpoints', async () => {
  const prevUrl = process.env.WAHA_API_URL;
  const prevChannel = process.env.WHATSAPP_CHANNEL_ID;
  const prevKey = process.env.WAHA_API_KEY;
  const prevSession = process.env.WAHA_SESSION;
  const originalFetch = global.fetch;

  process.env.WAHA_API_URL = 'http://waha:3000/';
  process.env.WHATSAPP_CHANNEL_ID = '120363999888777666';
  process.env.WAHA_API_KEY = 'secret-waha-key';
  process.env.WAHA_SESSION = 'default';

  const calls: Array<{ url: string; headers: any; body: any }> = [];
  global.fetch = (async (url: any, init: any) => {
    calls.push({
      url: String(url),
      headers: init?.headers,
      body: JSON.parse(String(init?.body || '{}'))
    });
    return {
      ok: true,
      status: 201,
      json: async () => ({ id: { _serialized: 'true_120363999888777666@newsletter_ABC123' } })
    } as any;
  }) as any;

  const tmpPhoto = path.join(os.tmpdir(), `waha_test_${Date.now()}.jpg`);
  fs.writeFileSync(tmpPhoto, Buffer.from('fake-jpeg-bytes'));

  try {
    const pub = new WhatsAppDirectPublisher();
    assert.equal(pub.isConfigured(), true);

    const textRes = await pub.publish({ mediaType: 'text', description: 'Matchday picks!' });
    assert.equal(textRes.status, 'SUCCESS');
    assert.equal(textRes.remotePostId, 'true_120363999888777666@newsletter_ABC123');
    assert.equal(calls[0].url, 'http://waha:3000/api/sendText');
    assert.equal(calls[0].headers['X-Api-Key'], 'secret-waha-key');
    assert.equal(calls[0].body.chatId, '120363999888777666@newsletter');
    assert.equal(calls[0].body.text, 'Matchday picks!');

    const photoRes = await pub.publish({
      mediaType: 'photo',
      mediaPath: tmpPhoto,
      filename: 'picks.jpg',
      description: 'Today slip'
    });
    assert.equal(photoRes.status, 'SUCCESS');
    assert.equal(calls[1].url, 'http://waha:3000/api/sendImage');
    assert.equal(calls[1].body.chatId, '120363999888777666@newsletter');
    assert.equal(calls[1].body.caption, 'Today slip');
    assert.equal(calls[1].body.file.mimetype, 'image/jpeg');
    assert.equal(calls[1].body.file.filename, 'picks.jpg');
    assert.equal(calls[1].body.file.data, Buffer.from('fake-jpeg-bytes').toString('base64'));
  } finally {
    global.fetch = originalFetch;
    try {
      if (fs.existsSync(tmpPhoto)) fs.unlinkSync(tmpPhoto);
    } catch {}
    if (prevUrl !== undefined) process.env.WAHA_API_URL = prevUrl;
    else delete process.env.WAHA_API_URL;
    if (prevChannel !== undefined) process.env.WHATSAPP_CHANNEL_ID = prevChannel;
    else delete process.env.WHATSAPP_CHANNEL_ID;
    if (prevKey !== undefined) process.env.WAHA_API_KEY = prevKey;
    else delete process.env.WAHA_API_KEY;
    if (prevSession !== undefined) process.env.WAHA_SESSION = prevSession;
    else delete process.env.WAHA_SESSION;
  }
});
