import fs from 'fs';
import path from 'path';
import {
  DirectMediaType,
  DirectPostPayload,
  DirectPostResult,
  IDirectPostPublisher
} from '../types';

/**
 * Normalizes a WhatsApp Channel / chat identifier for WAHA.
 * Numeric channel IDs automatically receive the `@newsletter` suffix.
 */
export function normalizeWhatsAppChannelId(rawId: string): string {
  const trimmed = String(rawId || '').trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) return trimmed;
  return `${trimmed}@newsletter`;
}

/**
 * WhatsApp Channel Publisher for Direct Social Posts via self-hosted WAHA
 * (`devlikeapro/waha` — free & open-source).
 * Supports text (`/api/sendText`), photo (`/api/sendImage`), and video (`/api/sendVideo`).
 */
export class WhatsAppDirectPublisher implements IDirectPostPublisher {
  public readonly id = 'whatsapp';
  public readonly name = 'WhatsApp';
  public readonly subtitle = 'Channel broadcast · Text, photo & caption';
  public readonly color = '#25D366';
  public readonly supportedMediaTypes: DirectMediaType[] = ['text', 'photo', 'video'];

  isConfigured(): boolean {
    return Boolean(process.env.WAHA_API_URL?.trim() && process.env.WHATSAPP_CHANNEL_ID?.trim());
  }

  private resolveMimeType(filename: string, mediaType: DirectMediaType): string {
    const ext = path.extname(filename).toLowerCase();
    if (mediaType === 'video') {
      if (ext === '.mov') return 'video/quicktime';
      if (ext === '.webm') return 'video/webm';
      if (ext === '.3gp') return 'video/3gpp';
      return 'video/mp4';
    }
    if (ext === '.png') return 'image/png';
    if (ext === '.webp') return 'image/webp';
    if (ext === '.gif') return 'image/gif';
    return 'image/jpeg';
  }

  private buildHeaders(apiKey?: string): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    };
    if (apiKey) {
      headers['X-Api-Key'] = apiKey;
    }
    return headers;
  }

  private extractMessageId(data: any): string | undefined {
    if (!data || typeof data !== 'object') return undefined;
    if (typeof data.id === 'string') return data.id;
    if (typeof data.id?._serialized === 'string') return data.id._serialized;
    if (typeof data.key?.id === 'string') return data.key.id;
    if (typeof data.messageId === 'string') return data.messageId;
    return undefined;
  }

  private buildWhatsAppPostUrl(data: any): string | undefined {
    const inviteBase = process.env.WHATSAPP_CHANNEL_INVITE_URL?.trim().replace(/\/+$/, '');
    if (!inviteBase) return undefined;
    const rawServerId =
      data?.server_id ??
      data?._data?.server_id ??
      data?._data?.serverId ??
      data?.serverId;
    if (rawServerId !== undefined && rawServerId !== null && String(rawServerId).trim()) {
      return `${inviteBase}/${String(rawServerId).trim()}`;
    }
    return inviteBase;
  }

  private appendReferenceFooter(text: string, payload: DirectPostPayload): string {
    const ref = payload.replyToPost;
    if (!ref) return text;
    let footer = '';
    if (ref.remoteUrl) {
      footer = `↩️ Previous post: ${ref.remoteUrl}`;
    } else if (ref.previewText) {
      const clean = ref.previewText.replace(/\s+/g, ' ').trim();
      const short = clean.length > 70 ? `${clean.slice(0, 67)}...` : clean;
      footer = `↩️ Re: "${short}"`;
    }
    if (!footer) return text;
    return text ? `${text}\n\n${footer}` : footer;
  }

  async publish(payload: DirectPostPayload): Promise<DirectPostResult> {
    const rawBaseUrl = process.env.WAHA_API_URL?.trim();
    const rawChannelId = process.env.WHATSAPP_CHANNEL_ID?.trim();
    const apiKey = process.env.WAHA_API_KEY?.trim();
    const session = process.env.WAHA_SESSION?.trim() || 'default';

    if (!rawBaseUrl || !rawChannelId) {
      return {
        platform: this.id,
        platformName: this.name,
        status: 'FAILED',
        error:
          'WhatsApp is not configured (missing WAHA_API_URL or WHATSAPP_CHANNEL_ID in production.env).'
      };
    }

    const baseUrl = rawBaseUrl.replace(/\/+$/, '');
    const chatId = normalizeWhatsAppChannelId(rawChannelId);
    const headers = this.buildHeaders(apiKey);

    // 1. Text-only broadcast
    if (payload.mediaType === 'text' || !payload.mediaPath) {
      const rawText = (payload.description || '').trim();
      if (!rawText) {
        return {
          platform: this.id,
          platformName: this.name,
          status: 'FAILED',
          error: 'Please enter a text description to post.'
        };
      }
      const text = this.appendReferenceFooter(rawText, payload);

      try {
        console.log(`[WhatsAppDirect] 📤 Sending text message to WhatsApp channel "${chatId}"...`);
        const response = await fetch(`${baseUrl}/api/sendText`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            session,
            chatId,
            text
          })
        });

        const data: any = await response.json().catch(() => ({}));
        if (!response.ok) {
          const errMsg =
            data?.message || data?.error || `WAHA API error (HTTP ${response.status})`;
          console.error(`[WhatsAppDirect] ❌ Text post failed: ${errMsg}`);
          return {
            platform: this.id,
            platformName: this.name,
            status: 'FAILED',
            error: errMsg
          };
        }

        const remotePostId = this.extractMessageId(data);
        const remoteUrl = this.buildWhatsAppPostUrl(data);
        console.log(
          `[WhatsAppDirect] ✅ Text posted to WhatsApp channel! Message ID: ${remotePostId || 'ok'}`
        );
        return {
          platform: this.id,
          platformName: this.name,
          status: 'SUCCESS',
          remotePostId,
          remoteUrl
        };
      } catch (err: any) {
        console.error(`[WhatsAppDirect] ❌ Text post unexpected error:`, err?.message);
        return {
          platform: this.id,
          platformName: this.name,
          status: 'FAILED',
          error: err?.message || 'Failed to reach WAHA WhatsApp gateway'
        };
      }
    }

    // 2. Photo or Video broadcast with caption
    if (!fs.existsSync(payload.mediaPath)) {
      return {
        platform: this.id,
        platformName: this.name,
        status: 'FAILED',
        error: 'Uploaded media file could not be found on server.'
      };
    }

    try {
      const fileBuffer = fs.readFileSync(payload.mediaPath);
      const effectiveFilename =
        payload.filename || (payload.mediaType === 'video' ? 'video.mp4' : 'photo.jpg');
      const mimeType = this.resolveMimeType(effectiveFilename, payload.mediaType);
      const base64Data = fileBuffer.toString('base64');
      const caption = this.appendReferenceFooter((payload.description || '').trim(), payload);

      const endpoint = payload.mediaType === 'video' ? 'sendVideo' : 'sendImage';
      const apiUrl = `${baseUrl}/api/${endpoint}`;

      console.log(
        `[WhatsAppDirect] 📤 Sending ${payload.mediaType} to WhatsApp channel "${chatId}"...`
      );

      const response = await fetch(apiUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          session,
          chatId,
          file: {
            mimetype: mimeType,
            filename: effectiveFilename,
            data: base64Data
          },
          caption
        })
      });

      const data: any = await response.json().catch(() => ({}));
      if (!response.ok) {
        const errMsg =
          data?.message || data?.error || `WAHA API error (HTTP ${response.status})`;
        console.error(`[WhatsAppDirect] ❌ Media post failed: ${errMsg}`);
        return {
          platform: this.id,
          platformName: this.name,
          status: 'FAILED',
          error: errMsg
        };
      }

      const remotePostId = this.extractMessageId(data);
      const remoteUrl = this.buildWhatsAppPostUrl(data);
      console.log(
        `[WhatsAppDirect] ✅ ${payload.mediaType} posted to WhatsApp channel! Message ID: ${remotePostId || 'ok'}`
      );
      return {
        platform: this.id,
        platformName: this.name,
        status: 'SUCCESS',
        remotePostId,
        remoteUrl
      };
    } catch (err: any) {
      console.error(`[WhatsAppDirect] ❌ Media post unexpected error:`, err?.message);
      return {
        platform: this.id,
        platformName: this.name,
        status: 'FAILED',
        error: err?.message || 'Failed to publish media to WhatsApp channel'
      };
    }
  }
}
