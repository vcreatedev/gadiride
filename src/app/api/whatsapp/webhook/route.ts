import { randomUUID, timingSafeEqual } from "node:crypto";
import { parseWhatsAppText, refOf, type Parsed } from "@/lib/whatsappParser";
import { appendPhotos, findByName, getWriteClient, processOperation } from "@/lib/whatsappImport";
import { WHATSAPP_UPLOADERS_ID, normalizePhone } from "@/lib/whatsappUploaders";
import { SETTLE_MS, TEXT_WAIT_MS, addToPending, alreadySeen, claimPost, claimStragglers, freshParts, getPending, pendingId } from "@/lib/whatsappBatch";

/**
 * WhatsApp webhook: adds, updates and deletes vehicles and drivers from posts in a WhatsApp group.
 *
 * Only senders approved in the admin → WhatsApp uploaders can post. They post in any group (or direct
 * chat) that the Green API number is in. Photos and details sent as separate messages, and every
 * photo of an album, are joined into one post (lib/whatsappBatch.ts).
 *
 * Env:
 *   WHATSAPP_WEBHOOK_TOKEN    Required. Same value as Green API's webhookUrlToken, sent as
 *                             "Authorization: Bearer <token>". Without it every request is refused.
 *   WHATSAPP_UPLOAD_GROUP_ID  Optional. Exact group chat id (1203...@g.us); only that group is accepted.
 *   SANITY_API_WRITE_TOKEN    Editor token used to write.
 */

export const dynamic = "force-dynamic";
// Waiting for the rest of an album, then uploading every photo, can take a while
export const maxDuration = 60;

// Green API webhook types that carry a message someone posted. Delivery statuses etc. are ignored.
const MESSAGE_TYPES = new Set(["incomingMessageReceived", "outgoingMessageReceived"]);

// Recent events on this server instance, shown by GET to holders of the webhook token
const recent: Record<string, unknown>[] = [];
const log = (entry: Record<string, unknown>) => {
  recent.unshift({ timestamp: new Date().toISOString(), ...entry });
  if (recent.length > 20) recent.pop();
};

// "Bearer abc", "'abc'" and "abc" all compare as "abc"
const clean = (v: unknown) => String(v || "").trim().replace(/^(Bearer|Basic)\s+/i, "").replace(/^['"]|['"]$/g, "").trim();

function hasValidToken(req: Request) {
  const expected = Buffer.from(clean(process.env.WHATSAPP_WEBHOOK_TOKEN));
  if (!expected.length) return false;
  const given = Buffer.from(clean(req.headers.get("authorization")));
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/* Approved, active numbers, read fresh each message so a change in the admin applies to the next post */
async function approvedUploaders() {
  const doc: { uploaders?: { name?: string; phone?: string }[]; groups?: { name?: string; chatId?: string }[] } | null = await getWriteClient().fetch(
    `*[_id == $id][0]{ "uploaders": uploaders[active != false]{name, phone}, "groups": groups[active != false]{name, chatId} }`,
    { id: WHATSAPP_UPLOADERS_ID },
  );
  const people = new Map((doc?.uploaders || []).map((u) => [normalizePhone(u.phone), u.name || u.phone || ""] as const).filter(([p]) => p));
  // Everyone in an allowed group may post; ids are kept with "@g.us"
  const groups = new Map((doc?.groups || []).filter((g) => g.chatId).map((g) => [g.chatId!.toLowerCase().replace(/(@g\.us)?$/, "@g.us"), g.name || g.chatId!] as const));
  return { people, groups, size: people.size + groups.size };
}

export async function GET(req: Request) {
  const status: Record<string, unknown> = {
    status: "active",
    writeTokenConfigured: Boolean(process.env.SANITY_API_WRITE_TOKEN),
    webhookTokenConfigured: Boolean(clean(process.env.WHATSAPP_WEBHOOK_TOKEN)),
  };
  if (hasValidToken(req)) {
    status.approvedUploaders = await approvedUploaders().then((a) => a.size).catch((e: Error) => `could not read: ${e.message}`);
    status.recentLogs = recent;
  }
  return Response.json(status);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* Green API resends a message every minute until it gets a 200, so problems found after a message
   was accepted are answered with 200 and logged, never with an error status. */
const done = (payload: Record<string, unknown>) => Response.json(payload);

/* What a post is about, as "kind:name", so late album photos can find it */
function keyFor(text: string) {
  const p = parseWhatsAppText(text);
  return `${p.kind}:${(refOf(p) || `new-${randomUUID().slice(0, 6)}`).toLowerCase()}`;
}

async function run(parsed: Parsed, photos: string[], context: Record<string, unknown>) {
  log({ type: "processing", action: parsed.action, kind: parsed.kind, name: parsed.name, photos: photos.length, ...context });
  try {
    const result = await processOperation(parsed, photos);
    log({ type: "completed", ...result, name: parsed.name });
    return done({ success: true, ...result });
  } catch (error) {
    const message = (error as Error).message;
    log({ type: "error", action: parsed.action, name: parsed.name, message });
    console.error("[WhatsApp] Operation failed:", error);
    return done({ success: false, error: message });
  }
}

/* Photos from the end of an album, added to what was made a moment ago. That may still be uploading
   its own photos, so wait for it to exist. */
async function addLatePhotos(key: string, photos: string[]) {
  const [kind, ...rest] = key.split(":");
  const name = rest.join(":");
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      return done({ success: true, ...(await appendPhotos(kind as "vehicle" | "driver", name, photos)) });
    } catch (error) {
      if (!/not found/i.test((error as Error).message) || attempt === 5) {
        log({ type: "error", action: "photos_added", name, message: (error as Error).message });
        return done({ success: false, error: (error as Error).message });
      }
      await sleep(3000);
    }
  }
  return done({ success: false, error: "Not found" });
}

export async function POST(req: Request) {
  try {
    if (!hasValidToken(req)) {
      const reason = clean(process.env.WHATSAPP_WEBHOOK_TOKEN) ? "Missing or wrong webhook token" : "WHATSAPP_WEBHOOK_TOKEN is not set on the server";
      log({ type: "rejected", reason });
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body: any = await req.json().catch(() => ({}));
    const file = body.messageData?.fileMessageData;
    const seen = { id: body.idMessage, webhook: body.typeWebhook, message: body.messageData?.typeMessage, mimeType: file?.mimeType, hasFile: Boolean(file?.downloadUrl), chatId: body.senderData?.chatId };
    console.log("[WhatsApp] Received", seen);
    const ignore = (reason: string) => {
      console.log(`[WhatsApp] Ignored: ${reason}`, { id: seen.id });
      log({ type: "ignored", reason, ...seen });
      return done({ ignored: true, reason });
    };

    if (body.typeWebhook && !MESSAGE_TYPES.has(body.typeWebhook)) return ignore(`Webhook type '${body.typeWebhook}' is not a posted message`);

    const text = String(file?.caption || body.messageData?.extendedTextMessageData?.text || body.messageData?.textMessageData?.textMessage || body.text || body.caption || "").trim();

    // Only photos can be used; other files (videos, PDFs, voice notes) are ignored
    const mimeType = String(file?.mimeType || "");
    if (mimeType && !mimeType.startsWith("image/")) return ignore(`Only photos can be uploaded (got ${mimeType})`);
    const photos: string[] = file?.downloadUrl ? [file.downloadUrl] : Array.isArray(body.images) ? body.images : body.imageUrl ? [body.imageUrl] : [];

    const chatId = String(body.senderData?.chatId || body.chatId || "");
    const chatName = String(body.senderData?.chatName || body.chatName || "");
    // In a direct chat the chat id is the sender's own id
    const sender = String(body.senderData?.sender || body.sender || (chatId.endsWith("@g.us") ? "" : chatId));

    const onlyGroup = (process.env.WHATSAPP_UPLOAD_GROUP_ID || "").trim().toLowerCase();
    if (onlyGroup && chatId.toLowerCase() !== onlyGroup) return ignore("Message is not from the upload group");

    const senderPhone = normalizePhone(sender);
    const approved = await approvedUploaders();
    const group = approved.groups.get(chatId.toLowerCase());
    const uploader = group ? `${group} (${senderPhone || "member"})` : approved.people.get(senderPhone);
    if (!uploader) {
      const reason = approved.size === 0 ? "No approved numbers or groups in the admin yet" : "Sender is not approved";
      log({ type: "ignored", reason, sender, chatId, chatName });
      return done({ ignored: true, reason });
    }
    if (!text && photos.length === 0) return ignore("No photo or details in this message");

    const context = { group: (chatName || chatId).toLowerCase(), chatId, uploader };
    const ts = Number(body.timestamp) || Math.floor(Date.now() / 1000);
    const messageId = String(body.idMessage || "");
    const pendingKey = pendingId(chatId, senderPhone);
    const pending = await getPending(pendingKey);
    if (alreadySeen(pending, messageId)) return ignore("Already handled this message");

    // A text on its own that changes or deletes something runs straight away, unless photos sent
    // just before it are waiting to be joined to it. A text for something new waits for its photos.
    if (photos.length === 0) {
      const parsed = parseWhatsAppText(text);
      const photosWaiting = freshParts(pending, ts).photos.length > 0;
      const isNew = parsed.action === "add" && !(await findByName(parsed.kind, refOf(parsed)).catch(() => true));
      if (parsed.action === "delete" || (parsed.kind === "trip" && parsed.action !== "add") || (!photosWaiting && !isNew)) return run(parsed, [], context);
    }

    await addToPending(pendingKey, { messageId, ts, photos, text });

    const now = freshParts(await getPending(pendingKey), ts);
    if (now.text && now.photos.length) {
      // Complete: give the rest of the album a moment to arrive, then make it with everything
      await sleep(SETTLE_MS);
      const claimed = await claimPost(pendingKey, ts, keyFor);
      if (claimed) {
        log({ type: "combined", note: `Joined ${claimed.photos.length} photo(s) with the details` });
        return run(parseWhatsAppText(claimed.text), claimed.photos, context);
      }
    }

    if (now.text && !now.photos.length) {
      // Details with no photo: give photos a moment to follow, then make it with the fallback photo
      await sleep(TEXT_WAIT_MS);
      const claimed = await claimPost(pendingKey, ts, keyFor, true);
      if (claimed) {
        log({ type: "combined", note: claimed.photos.length ? `Joined ${claimed.photos.length} photo(s) with the details` : "No photo came: using the fallback photo" });
        return run(parseWhatsAppText(claimed.text), claimed.photos, context);
      }
    }

    // A photo from the end of an album whose post was just made
    const late = await claimStragglers(pendingKey, ts);
    if (late) return addLatePhotos(late.key, late.photos);

    const waiting = freshParts(await getPending(pendingKey), ts);
    const note = waiting.text ? "Details received, waiting for the photo" : waiting.photos.length ? `${waiting.photos.length} photo(s) received, waiting for the details` : "Joined to a post made from the same album";
    log({ type: "waiting", note, ...context });
    return done({ status: "waiting", message: note });
  } catch (error) {
    // Before the message was accepted (e.g. Sanity unreachable): Green API will resend it.
    log({ type: "error", message: (error as Error).message });
    console.error("[WhatsApp] Error:", error);
    return Response.json({ error: (error as Error).message || "Internal server error" }, { status: 500 });
  }
}
