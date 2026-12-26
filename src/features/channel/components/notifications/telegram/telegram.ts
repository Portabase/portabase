import {RemoteRefusal} from "@/features/channel/utils/remote-answer";
import type { EventPayload, DispatchResult } from '@/features/notifications/types';

export async function sendTelegram(
  config: {
    telegramBotToken: string;
    telegramChatId: string;
    telegramTopicId?: string;
  },
  payload: EventPayload,
): Promise<DispatchResult> {
  const { telegramBotToken, telegramChatId, telegramTopicId } = config;

  const escapeHtml = (unsafe: string) => {
    return unsafe
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  };

  const title = escapeHtml(payload.title);
  const message = escapeHtml(payload.message);
  const level = escapeHtml(payload.level.toUpperCase());
  const dataString = payload.data
    ? escapeHtml(JSON.stringify(payload.data, null, 2).substring(0, 1000))
    : "";

  const text = `<b>${title}</b>\n\n${message}\n\nLevel: <code>${level}</code>${payload.data ? `\n\nData:\n<pre>${dataString}</pre>` : ""}`;

  const body: Record<string, any> = {
    chat_id: telegramChatId,
    text,
    parse_mode: "HTML",
  };

  if (telegramTopicId) {
    body.message_thread_id = Number(telegramTopicId);
  }

  const res = await fetch(
    `https://api.telegram.org/bot${telegramBotToken}/sendMessage`,
    {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    },
  );

  if (!res.ok) throw new RemoteRefusal("Telegram", res.status, await res.text());

  return {
    success: true,
    provider: "telegram",
    message: "Sent to Telegram",
  };
}
