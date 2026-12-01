import { revalidateTag } from "next/cache";
import { randomUUID } from "node:crypto";
import { client } from "@/sanity/client";
import { LOCATION_OPTIONS } from "@/data/cities";
import { SANITY_TAG } from "@/lib/content";
import type { Kind, Parsed } from "@/lib/whatsappParser";
import { defaultSpecs, defaultSummary, freeSlug, slugify } from "@/sanity/vehicleForm";

const TYPE_OF: Record<Kind, string> = { vehicle: "vehicle", driver: "driver" };
const MAX_PHOTOS = 13; // the vehicle form's limit
const newKey = () => randomUUID().replace(/-/g, "").slice(0, 12);

type SpecRow = { _key: string; _type: string; label?: string; value?: string };

/** The post's specifications written into the vehicle's rows: a label it has gets the new value, a new label a new row. */
export function mergeSpecs(rows: SpecRow[], given: { label: string; value: string }[]): SpecRow[] {
  const out = rows.map((r) => ({ ...r }));
  for (const s of given) {
    const row = out.find((r) => r.label?.trim().toLowerCase() === s.label.toLowerCase());
    if (row) row.value = s.value;
    else out.push({ _key: newKey(), _type: "spec", ...s });
  }
  return out;
}

export function getWriteClient() {
  const token = (process.env.SANITY_API_WRITE_TOKEN || "").replace(/^Value:\s*/i, "").trim().replace(/^['"]|['"]$/g, "");
  if (!token) throw new Error("SANITY_API_WRITE_TOKEN is missing in environment variables");
  if (!client) throw new Error("Sanity is not configured (NEXT_PUBLIC_SANITY_PROJECT_ID)");
  return client.withConfig({ token, useCdn: false });
}

type Found = { _id: string; name: string; slug?: string; count: number; specs?: SpecRow[] };

/** The published vehicle or driver with this name (case-insensitive). */
export async function findByName(kind: Kind, name: string): Promise<Found | null> {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  return getWriteClient().fetch(
    `*[_type == $t && !(_id in path("drafts.**")) && lower(name) == $n][0]{ _id, name, "slug": slug.current, "count": count(gallery), specs }`,
    { t: TYPE_OF[kind], n },
  );
}

const flush = () => revalidateTag(SANITY_TAG);

async function uploadPhoto(url: string, label: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Could not download the photo (${res.status})`);
  const contentType = res.headers.get("content-type") || "image/jpeg";
  const asset = await getWriteClient().assets.upload("image", Buffer.from(await res.arrayBuffer()), { filename: `${slugify(label) || "photo"}-${Date.now()}.jpg`, contentType });
  return asset._id;
}

const photoItem = (ref: string, alt: string) => ({ _key: newKey(), _type: "image", asset: { _type: "reference", _ref: ref }, alt });

/** A vehicle type by its ID or name; it also decides the vehicle's group. */
async function findType(type?: string) {
  const t = (type || "").trim().toLowerCase();
  if (!t) return null;
  return getWriteClient().fetch<{ _id: string; group: string; key: string } | null>(
    `*[_type == "vehicleType" && (key.current == $t || lower(name) == $t)][0]{ _id, group, "key": key.current }`,
    { t },
  );
}

function checkPlace(p: Parsed) {
  if (p.pincode && !/^[1-9]\d{5}$/.test(p.pincode)) throw new Error(`"${p.pincode}" is not a 6-digit pincode.`);
  if (!p.location) return undefined;
  const city = LOCATION_OPTIONS.find((c) => c.toLowerCase() === p.location!.toLowerCase());
  if (!city) throw new Error(`"${p.location}" is not one of the cities on the site. Use a city from the admin's Location list.`);
  return city;
}

/** Fields the post states, in the shape of the document. Anything it leaves out is left alone. */
async function fieldsFrom(p: Parsed) {
  const location = checkPlace(p);
  const own = {
    ...(location && { location }),
    ...(p.area !== undefined && { area: p.area }),
    ...(p.pincode !== undefined && { pincode: p.pincode }),
    ...(p.available !== undefined && { available: p.available }),
  };
  if (p.kind === "driver") {
    return {
      ...own,
      ...(p.summary !== undefined && { about: p.summary }),
      ...(p.experience !== undefined && { experience: p.experience }),
      ...(p.licence !== undefined && { licence: p.licence }),
      ...(p.duty !== undefined && { duty: p.duty }),
      ...(p.drives && { drives: p.drives }),
      ...(p.languages && { languages: p.languages }),
      ...(p.verified !== undefined && { verified: p.verified }),
    };
  }
  const type = p.type ? await findType(p.type) : null;
  if (p.type && !type) throw new Error(`Vehicle type "${p.type}" not found. Use one from Catalog setup → All vehicle types (e.g. hatchback, sedan, suv, tempo, truck).`);
  return {
    ...own,
    ...(type && { type: { _type: "reference", _ref: type._id }, group: type.group }),
    ...(p.pricePerDay !== undefined && { pricePerDay: p.pricePerDay }),
    ...(p.summary !== undefined && { summary: p.summary }),
    ...(p.options && { options: p.options }),
    ...(p.whatsappNumber !== undefined && { whatsappNumber: p.whatsappNumber }),
    ...(p.phone !== undefined && { phone: p.phone }),
    ...(p.featured !== undefined && { featured: p.featured }),
  };
}

/** Adds, updates or deletes the vehicle or driver a post describes, with the photos sent with it. */
export async function processOperation(p: Parsed, photoUrls: string[] = []) {
  const wc = getWriteClient();
  const label = p.kind === "driver" ? "driver" : "vehicle";
  if (!p.name) throw new Error(`Say which ${label}: add a line like "Name: Maruti Swift".`);
  const found = await findByName(p.kind, p.name);

  if (p.action === "delete") {
    if (!found) throw new Error(`No ${label} named "${p.name}" found.`);
    await wc.transaction().delete(found._id).delete(`drafts.${found._id}`).commit();
    flush();
    return { action: "deleted", message: `Deleted ${label} "${found.name}" from the website.` };
  }

  const fields = await fieldsFrom(p);
  const specs = p.kind === "vehicle" ? p.specs : undefined;

  if (found) {
    if (p.action === "update" && !Object.keys(fields).length && !specs && !p.rename && !photoUrls.length) {
      throw new Error(`Nothing to change for "${found.name}". Add lines such as "Price: 1599".`);
    }
    const patch = wc.patch(found._id).set({ ...fields, ...(p.rename && { name: p.rename }) });
    if (specs) patch.set({ specs: mergeSpecs(found.specs ?? [], specs) });
    // Mileage is a specification row now; the old Mileage box would only repeat it (as the admin's "Move into the list" does)
    if (specs?.some((s) => /mileage/i.test(s.label))) patch.unset(["mileage"]);
    const room = Math.max(0, MAX_PHOTOS - found.count);
    const refs = await Promise.all((p.kind === "driver" ? photoUrls.slice(0, 1) : photoUrls.slice(0, room)).map((u) => uploadPhoto(u, p.name)));
    if (p.kind === "driver" && refs[0]) patch.set({ photo: { _type: "image", asset: { _type: "reference", _ref: refs[0] } } });
    else if (refs.length) patch.setIfMissing({ gallery: [] }).append("gallery", refs.map((r) => photoItem(r, found.name)));
    await patch.commit();
    flush();
    return { action: refs.length ? "updated_with_photos" : "updated", message: `Updated ${label} "${p.rename || found.name}"${refs.length ? ` (+${refs.length} photo${refs.length > 1 ? "s" : ""})` : ""}.` };
  }

  if (p.action === "update") throw new Error(`No ${label} named "${p.name}" found to update.`);

  // New one
  if (p.kind === "vehicle" && !p.type) throw new Error('Cannot add the vehicle: missing "Type" (e.g. Type: hatchback).');
  const refs = await Promise.all((p.kind === "driver" ? photoUrls.slice(0, 1) : photoUrls.slice(0, MAX_PHOTOS)).map((u) => uploadPhoto(u, p.name)));
  const base = { name: p.name, available: true, order: 0, location: "Hyderabad", ...fields };

  if (p.kind === "driver") {
    await wc.create({ _type: "driver", ...base, ...(refs[0] && { photo: { _type: "image", asset: { _type: "reference", _ref: refs[0] } } }) });
  } else {
    // Same starting rows, sample description and page address as a vehicle added in the admin (vehicleForm.ts)
    const group = (fields as { group?: string }).group;
    const taken = new Set(await wc.fetch<string[]>(`*[_type == "vehicle" && defined(slug.current)].slug.current`));
    await wc.create({
      _type: "vehicle", featured: false, photoFit: "cover", photoBackground: "studio", photoZoom: 100, summary: defaultSummary(group),
      ...base, slug: { _type: "slug", current: freeSlug(slugify(p.name) || "vehicle", taken) },
      specs: mergeSpecs(defaultSpecs(group), specs ?? []),
      ...(refs.length && { gallery: refs.map((r) => photoItem(r, p.name)) }),
    });
  }
  flush();
  return { action: "created", message: `Added ${label} "${p.name}"${refs.length ? ` with ${refs.length} photo${refs.length > 1 ? "s" : ""}` : ""}.` };
}

/** Photos from the end of an album, added to the vehicle or driver made a moment ago. */
export async function appendPhotos(kind: Kind, name: string, photoUrls: string[]) {
  const found = await findByName(kind, name);
  if (!found) throw new Error(`${kind} "${name}" not found.`);
  if (kind === "driver") return { action: "photos_ignored", message: "A driver has one photo." };
  const refs = await Promise.all(photoUrls.slice(0, Math.max(0, MAX_PHOTOS - found.count)).map((u) => uploadPhoto(u, name)));
  if (refs.length) await getWriteClient().patch(found._id).setIfMissing({ gallery: [] }).append("gallery", refs.map((r) => photoItem(r, found.name))).commit();
  flush();
  return { action: "photos_added", message: `Added ${refs.length} photo(s) to "${found.name}".` };
}
