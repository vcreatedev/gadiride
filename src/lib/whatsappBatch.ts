import { createHash, randomUUID } from "node:crypto";
import { getWriteClient } from "@/lib/whatsappImport";

/* ═══════════════════════════════════════════════════════════════════
   Joining WhatsApp messages into one vehicle or driver post (app/api/whatsapp/webhook)

   WhatsApp sends each photo of an album as its own message, with the caption on one of them, and
   people also send the photos and the details as separate messages. Green API delivers every
   message as its own request, and Vercel may run them on different servers at the same time, so
   what is waiting to be joined is kept in Sanity: one private document per sender and chat, under
   a dotted ID ("whatsappPending.<hash>") so it is never publicly readable.

   - Each photo, and each text, is added to the sender's document.
   - Once it holds both a text and a photo, the request that completed it waits SETTLE_MS for the
     rest of the album, then claims everything at once (only one request can: the claim is tied to
     the document's revision) and the vehicle or driver is made with all the photos.
   - An album photo that lands just after that, within STRAGGLER_SECONDS of the earlier photos,
     is added to the same vehicle.
   - Anything left waiting longer than KEEP_SECONDS is dropped, so an old photo can't end up on a
     later post.
   Times are WhatsApp's own message times, in seconds.
   ═══════════════════════════════════════════════════════════════════ */

export const SETTLE_MS = 8000;
// Details sent with no photo: wait this long for photos before making it without any (the fallback photo)
export const TEXT_WAIT_MS = 20000;
const KEEP_SECONDS = 2 * 60; // photos sent first wait this long for their details (and the reverse)
const STRAGGLER_SECONDS = 20;
const SEEN_LIMIT = 50;
const CLAIM_ATTEMPTS = 5;

type Photo = { _key: string; url: string; ts: number };
type Pending = { _rev: string; photos?: Photo[]; text?: { body: string; ts: number }; seen?: string[]; lastPost?: { key: string; photoTs: number } };

const key = () => randomUUID().replace(/-/g, "").slice(0, 12);
const isConflict = (error: unknown) => (error as { statusCode?: number })?.statusCode === 409;

export function pendingId(chatId: string, senderPhone: string) {
  const hash = createHash("sha256").update(`${chatId}|${senderPhone}`).digest("hex").slice(0, 24);
  return `whatsappPending.${hash}`;
}

export async function getPending(id: string): Promise<Pending | null> {
  return (await getWriteClient().getDocument<Pending>(id)) || null;
}

/* What is still waiting at `now`: photos oldest first, and the text if any */
export function freshParts(doc: Pending | null, now: number) {
  const cutoff = now - KEEP_SECONDS;
  const photos = (doc?.photos || []).filter((photo) => photo.ts >= cutoff).sort((a, b) => a.ts - b.ts);
  const text = doc?.text && doc.text.ts >= cutoff ? doc.text : null;
  return { photos, text };
}

/* Green API sends a message again when it gets no answer; each one is only handled once */
export const alreadySeen = (doc: Pending | null, messageId: string) => Boolean(messageId && doc?.seen?.includes(messageId));

export async function addToPending(id: string, { messageId, ts, photos = [], text = "" }: { messageId: string; ts: number; photos?: string[]; text?: string }) {
  /* One patch holds only one insert, so each append is its own patch in the same transaction */
  const transaction = getWriteClient()
    .transaction()
    .createIfNotExists({ _id: id, _type: "whatsappPending", photos: [], seen: [] })
    .patch(id, (patch) => patch.setIfMissing({ photos: [], seen: [] }));
  if (photos.length) transaction.patch(id, (patch) => patch.append("photos", photos.map((url) => ({ _key: key(), url, ts }))));
  if (text) transaction.patch(id, (patch) => patch.set({ text: { body: text, ts } }));
  if (messageId) transaction.patch(id, (patch) => patch.append("seen", [messageId]));
  await transaction.commit({ visibility: "sync" });
}

/* Takes the waiting text and photos, if there are both. `keyFor(text)` names what they make, so
   photos arriving after the claim can find it. Returns null when there is nothing complete to
   take (another request already took it). */
export async function claimPost(id: string, now: number, keyFor: (text: string) => string, textOnly = false) {
  for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
    const doc = await getPending(id);
    const { photos, text } = freshParts(doc, now);
    if (!doc || !text || (photos.length === 0 && !textOnly)) return null;

    const lastPost = { key: keyFor(text.body), photoTs: photos.length ? photos[photos.length - 1].ts : text.ts };
    try {
      await getWriteClient()
        .patch(id)
        .ifRevisionId(doc._rev)
        .set({ photos: [], lastPost, seen: (doc.seen || []).slice(-SEEN_LIMIT) })
        .unset(["text"])
        .commit({ visibility: "sync" });
      return { text: text.body, photos: photos.map((photo) => photo.url), key: lastPost.key };
    } catch (error) {
      if (isConflict(error)) continue; // another photo landed meanwhile: read again
      throw error;
    }
  }
  return null;
}

/* Waiting photos, with no text, that belong to the album of the post just made */
export async function claimStragglers(id: string, now: number) {
  for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
    const doc = await getPending(id);
    const last = doc?.lastPost;
    const { photos, text } = freshParts(doc, now);
    if (!doc || !last?.key || text || photos.length === 0) return null;

    const near = photos.filter((photo) => Math.abs(photo.ts - last.photoTs) <= STRAGGLER_SECONDS);
    if (!near.length) return null;
    const taken = new Set(near.map((photo) => photo._key));
    try {
      await getWriteClient()
        .patch(id)
        .ifRevisionId(doc._rev)
        .set({ photos: (doc.photos || []).filter((photo) => !taken.has(photo._key)) })
        .commit({ visibility: "sync" });
      return { key: last.key, photos: near.map((photo) => photo.url) };
    } catch (error) {
      if (isConflict(error)) continue;
      throw error;
    }
  }
  return null;
}
