import { revalidateTag } from "next/cache";
import { randomUUID } from "node:crypto";
import { client } from "@/sanity/client";
import { LIVE_DATASET, testOverlay } from "@/sanity/env";
import { LOCATION_OPTIONS } from "@/data/cities";
import { SANITY_TAG } from "@/lib/content";
import { refOf, type Kind, type Parsed } from "@/lib/whatsappParser";
import { defaultSpecs, defaultSummary, freeSlug, slugify } from "@/sanity/vehicleForm";

const TYPE_OF: Record<Kind, string> = { vehicle: "vehicle", driver: "driver", trip: "trip" };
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

/**
 * The published vehicle, driver or trip a post means. "#AP09AB1234" is a vehicle number (exact);
 * anything else is a name (case-insensitive), and if several vehicles share it the post must say which by number.
 * `unnumbered` only looks at vehicles that have no number yet (to give one to an existing vehicle).
 */
export async function findByName(kind: Kind, ref: string, unnumbered = false): Promise<Found | null> {
  const n = ref.trim().toLowerCase();
  if (!n) return null;
  const pick = `{ _id, name, "slug": slug.current, "count": count(gallery), specs }`;
  const base = `_type == $t && !(_id in path("drafts.**"))`;
  if (ref.startsWith("#")) return getWriteClient().fetch(`*[${base} && vehicleNumber == $v][0]${pick}`, { t: TYPE_OF[kind], v: ref.slice(1).toUpperCase() });
  const rows: Found[] = await getWriteClient().fetch(`*[${base} && lower(name) == $n${unnumbered ? " && !defined(vehicleNumber)" : ""}]${pick}`, { t: TYPE_OF[kind], n });
  if (rows.length > 1) throw new Error(`Several vehicles are named "${ref}": add a line like "Vehicle no: AP09AB1234" to say which.`);
  return rows[0] ?? null;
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

/** A 10-digit mobile, or with the country code; spaces, + and - are fine (same rule as the vehicle form). */
function cleanNumber(label: string, v?: string) {
  if (v === undefined) return undefined;
  const digits = v.replace(/[\s()+-]/g, "");
  if (!v.trim()) return "";
  if (!/^\d{10,13}$/.test(digits)) throw new Error(`${label} "${v}" is not a 10-digit mobile number (or with the country code, e.g. 91 98765 43210).`);
  return digits;
}

function checkPlace(p: Parsed) {
  if (p.pincode && !/^[1-9]\d{5}$/.test(p.pincode)) throw new Error(`"${p.pincode}" is not a 6-digit pincode.`);
  if (!p.location) return undefined;
  const city = LOCATION_OPTIONS.find((c) => c.toLowerCase() === p.location!.toLowerCase());
  if (!city) throw new Error(`"${p.location}" is not one of the cities on the site. Use a city from the admin's Location list.`);
  return city;
}

/** "Live from" / "Live until" / "Days" as ISO times. Drivers have no schedule. */
function scheduleOf(p: Parsed) {
  const { liveFrom, days } = p;
  let liveUntil = p.liveUntil;
  if (!liveFrom && !liveUntil && !days) return {};
  if (p.kind === "driver") throw new Error("Drivers cannot be scheduled: they have no Live from / Live until.");
  if (days && !liveUntil) liveUntil = new Date((liveFrom ? Date.parse(liveFrom) : Date.now()) + days * 864e5).toISOString();
  if (liveFrom && liveUntil && Date.parse(liveUntil) <= Date.parse(liveFrom)) throw new Error("Live until must be after Live from.");
  return { ...(liveFrom && { liveFrom }), ...(liveUntil && { liveUntil }) };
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
  if (p.vehicleNo && !/^[A-Z0-9]{6,12}$/.test(p.vehicleNo)) throw new Error(`Vehicle no "${p.vehicleNo}" must be 6 to 12 letters and digits, e.g. AP09AB1234.`);
  const type = p.type ? await findType(p.type) : null;
  if (p.type && !type) throw new Error(`Vehicle type "${p.type}" not found. Use one from Catalog setup → All vehicle types (e.g. hatchback, sedan, suv, tempo, truck).`);
  return {
    ...own,
    ...(type && { type: { _type: "reference", _ref: type._id }, group: type.group }),
    ...(p.vehicleNo && { vehicleNumber: p.vehicleNo }),
    ...(p.pricePerDay !== undefined && { pricePerDay: p.pricePerDay }),
    ...(p.summary !== undefined && { summary: p.summary }),
    ...(p.options && { options: p.options }),
    ...(p.whatsappNumber !== undefined && { whatsappNumber: cleanNumber("WhatsApp number", p.whatsappNumber) }),
    ...(p.phone !== undefined && { phone: cleanNumber("Phone number", p.phone) }),
    ...(p.featured !== undefined && { featured: p.featured }),
    ...scheduleOf(p),
  };
}

/** The one car a post's "Car:" line means: the exact name, else the only name containing it. */
export function pickCar<T extends { name: string }>(cars: T[], wanted: string): T {
  const w = wanted.trim().toLowerCase();
  const names = cars.map((c) => ({ c, n: c.name.trim().toLowerCase() }));
  let hits = names.filter((x) => x.n === w);
  if (!hits.length) hits = names.filter((x) => x.n.includes(w));
  if (hits.length === 1) return hits[0].c;
  const list = (hits.length ? hits : names).map((x) => x.c.name.trim()).join(", ");
  throw new Error(hits.length ? `Several cars match "${wanted}": ${list}. Write the full name of one.` : `No car without a number is named "${wanted}". Cars: ${list}.`);
}

/** A trip post: add one, or update or delete the one with this route, date and car. The car is named by its Vehicle no. */
async function processTrip(p: Parsed, photoUrls: string[] = []) {
  const wc = getWriteClient();
  const t = p.trip!;
  if (!t.from || !t.to) throw new Error('Say the route: "Route: Hyderabad → Vijayawada".');
  if (!p.vehicleNo) throw new Error('Vehicle no is required: the number of the car on the trip, e.g. "Vehicle no: AP09AB1234".');
  // The cars live in the live dataset on the test site, so look there
  const carsDb = testOverlay ? wc.withConfig({ dataset: LIVE_DATASET }) : wc;
  const findCar = (no: string) =>
    carsDb.fetch<{ _id: string; name: string } | null>(`*[_type == "vehicle" && group == "cars" && vehicleNumber == $v && !(_id in path("drafts.**"))][0]{_id, name}`, { v: no });
  const carByNumber = async (no: string) => {
    const car = await findCar(no);
    if (!car) throw new Error(`No car with Vehicle no ${no}. To add a trip, also write the car's name, e.g. "Car: Toyota Innova Crysta".`);
    return car;
  };
  // One-message form: a new trip may say "Car: Innova" with a number no car has yet; that car gets the number.
  // Never on the test site, whose cars are the live ones.
  let car = await findCar(p.vehicleNo);
  const attach = !car && p.action === "add" && !!t.car && !testOverlay;
  if (attach) {
    if (!/^[A-Z0-9]{6,12}$/.test(p.vehicleNo)) throw new Error(`Vehicle no "${p.vehicleNo}" must be 6 to 12 letters and digits, e.g. AP09AB1234.`);
    const free = await wc.fetch<{ _id: string; name: string }[]>(`*[_type == "vehicle" && group == "cars" && !defined(vehicleNumber) && !(_id in path("drafts.**"))]{_id, name}`);
    car = pickCar(free, t.car!);
  }
  if (!car) car = await carByNumber(p.vehicleNo);
  const same = `*[_type == "trip" && !(_id in path("drafts.**")) && lower(from) == $f && lower(to) == $t && date == $d && vehicle._ref == $c]`;
  const args = { f: t.from.toLowerCase(), t: t.to.toLowerCase(), d: t.date ?? "", c: car._id };
  if (p.action === "delete") {
    const ids = await wc.fetch<string[]>(`${same}._id`, args);
    if (!ids.length) throw new Error(`No trip ${p.name} with ${p.vehicleNo} found.`);
    const tx = wc.transaction();
    ids.forEach((id) => tx.delete(id).delete(`drafts.${id}`));
    await tx.commit();
    flush();
    return { action: "deleted", message: `Deleted trip ${p.name} (${p.vehicleNo}).` };
  }
  const schedule = scheduleOf(p) as { liveFrom?: string; liveUntil?: string };
  // The first photo sent is the trip's photo; with none the site shows the car's photo
  const photoRef = photoUrls[0] ? await uploadPhoto(photoUrls[0], p.name) : undefined;
  const photo = photoRef && { photo: { _type: "image", asset: { _type: "reference", _ref: photoRef } } };
  // "Book a seat" opens this number: the "WhatsApp:" line, else the driver's phone when it is a usable number
  const driver = t.driverPhone?.replace(/[\s()+-]/g, "") ?? "";
  const number = t.whatsapp ? cleanNumber("WhatsApp number", t.whatsapp) : /^\d{10,13}$/.test(driver) ? driver : undefined;
  const book = number && { whatsappNumber: number };
  if (p.action === "update") {
    if (!t.date) throw new Error('Say which trip: "Route: Hyderabad → Vijayawada", "Date: 02-12-2026" and "Vehicle no:" (add "Time:" if the car has several that day).');
    const rows = await wc.fetch<{ _id: string; time: string }[]>(`${same}{_id, time}`, args);
    const hit = t.time ? rows.filter((r) => r.time === t.time) : rows;
    if (!hit.length) throw new Error(`No trip ${p.name} with ${p.vehicleNo}${t.time ? ` at ${t.time}` : ""} found to update.`);
    if (hit.length > 1) throw new Error(`Several trips ${p.name} with ${p.vehicleNo}: add "Time: 6:00 PM" to say which.`);
    const set = {
      ...(t.newDate && { date: t.newDate }), ...(t.newTime && { time: t.newTime }),
      ...(t.via?.length && { via: t.via }), ...(t.seats !== undefined && { seats: t.seats }),
      ...(t.pricePerSeat !== undefined && { pricePerSeat: t.pricePerSeat }), ...(t.notes && { notes: t.notes }),
      ...(t.full !== undefined && { full: t.full }), ...(p.available !== undefined && { available: p.available }),
      ...(schedule.liveFrom && { liveFrom: schedule.liveFrom }), ...(schedule.liveUntil && { expiresAt: schedule.liveUntil }),
      ...photo, ...book,
      ...(t.newVehicleNo && { vehicle: { _type: "reference", _ref: (await carByNumber(t.newVehicleNo))._id, _weak: true } }),
    };
    if (!Object.keys(set).length) throw new Error('Nothing to change. Add lines such as "Seats left: 2" or "New time: 7:00 PM".');
    await wc.patch(hit[0]._id).set(set).commit();
    flush();
    return { action: "updated", message: `Updated trip ${p.name} (${p.vehicleNo}): ${Object.keys(set).join(", ")}.` };
  }
  if (!t.date || !t.time) throw new Error('A trip needs "Date: 25-11-2026" and "Time: 6:00 AM".');
  if (await wc.fetch<number>(`count(${same}[time == $time])`, { ...args, time: t.time })) {
    throw new Error(`Trip ${p.name} at ${t.time} with ${p.vehicleNo} is already there.`);
  }
  if (attach) await wc.patch(car._id).setIfMissing({ vehicleNumber: p.vehicleNo }).commit();
  await wc.create({
    _type: "trip", vehicle: { _type: "reference", _ref: car._id, _weak: true }, from: t.from, to: t.to,
    ...(t.via?.length && { via: t.via }), date: t.date, time: t.time, seats: t.seats ?? 3, full: false, available: true,
    ...(schedule.liveFrom && { liveFrom: schedule.liveFrom }), ...(schedule.liveUntil && { expiresAt: schedule.liveUntil }),
    ...(t.pricePerSeat !== undefined && { pricePerSeat: t.pricePerSeat }), ...(t.notes && { notes: t.notes }),
    ...photo, ...book,
  });
  flush();
  return { action: "created", message: `Added trip ${p.name} (${car.name.trim()}, ${t.time}).` };
}

/** Adds, updates or deletes the vehicle or driver a post describes, with the photos sent with it. */
export async function processOperation(p: Parsed, photoUrls: string[] = [], retried = false): Promise<{ action: string; message: string }> {
  if (p.kind === "trip") return processTrip(p, photoUrls);
  const wc = getWriteClient();
  const label = p.kind === "driver" ? "driver" : "vehicle";
  if (p.kind === "vehicle" && !p.vehicleNo) throw new Error('Vehicle no is required: add a line like "Vehicle no: AP09AB1234".');
  if (!p.name && !(p.kind === "vehicle" && p.vehicleNo)) throw new Error(`Say which ${label}: add a line like "Name: Maruti Swift"${p.kind === "vehicle" ? ' or "Vehicle no: AP09AB1234"' : ""}.`);
  let found = await findByName(p.kind, refOf(p));
  // An update that names a vehicle and gives its number for the first time: attach the number to it
  if (!found && p.kind === "vehicle" && p.vehicleNo && p.name && p.action === "update") found = await findByName(p.kind, p.name, true);

  if (p.action === "delete") {
    if (!found) throw new Error(`No ${label} ${p.name ? `named "${p.name}"` : `with number ${p.vehicleNo}`} found.`);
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

  if (p.action === "update") throw new Error(`No ${label} ${p.name ? `named "${p.name}"` : `with number ${p.vehicleNo}`} found to update.`);

  // New one
  if (!p.name) throw new Error(`Cannot add the ${label}: missing "Name".`);
  if (p.kind === "vehicle" && !p.type) throw new Error('Cannot add the vehicle: missing "Type" (e.g. Type: hatchback).');
  const refs = await Promise.all((p.kind === "driver" ? photoUrls.slice(0, 1) : photoUrls.slice(0, MAX_PHOTOS)).map((u) => uploadPhoto(u, p.name)));
  const base = { name: p.name, available: true, order: 0, location: "Hyderabad", ...fields };

  if (p.kind === "driver") {
    await wc.create({ _type: "driver", ...base, ...(refs[0] && { photo: { _type: "image", asset: { _type: "reference", _ref: refs[0] } } }) });
  } else {
    // Same starting rows, sample description and page address as a vehicle added in the admin (vehicleForm.ts)
    const group = (fields as { group?: string }).group;
    const taken = new Set(await wc.fetch<string[]>(`*[_type == "vehicle" && defined(slug.current)].slug.current`));
    // The ID comes from the vehicle number, so two posts with the same number at the same moment cannot both create it
    try {
      await wc.create({
      _id: `vehicle-reg-${p.vehicleNo!.toLowerCase()}`,
      _type: "vehicle", featured: false, photoFit: "cover", photoBackground: "studio", photoZoom: 100, summary: defaultSummary(group),
      ...base, slug: { _type: "slug", current: freeSlug(slugify(p.name) || "vehicle", taken) },
      specs: mergeSpecs(defaultSpecs(group), specs ?? []),
      ...(refs.length && { gallery: refs.map((r) => photoItem(r, p.name)) }),
      });
    } catch (error) {
      // Someone just added this number: it is an update now
      if (!retried && (error as { statusCode?: number }).statusCode === 409) return processOperation(p, photoUrls, true);
      throw error;
    }
  }
  flush();
  return { action: "created", message: `Added ${label} "${p.name}"${refs.length ? ` with ${refs.length} photo${refs.length > 1 ? "s" : ""}` : ""}.` };
}

/** Photos from the end of an album, added to the vehicle or driver made a moment ago. */
export async function appendPhotos(kind: Kind, name: string, photoUrls: string[]) {
  if (kind !== "vehicle") return { action: "photos_ignored", message: `A ${kind} has one photo.` };
  const found = await findByName(kind, name);
  if (!found) throw new Error(`${kind} "${name}" not found.`);
  const refs = await Promise.all(photoUrls.slice(0, Math.max(0, MAX_PHOTOS - found.count)).map((u) => uploadPhoto(u, name)));
  if (refs.length) await getWriteClient().patch(found._id).setIfMissing({ gallery: [] }).append("gallery", refs.map((r) => photoItem(r, found.name))).commit();
  flush();
  return { action: "photos_added", message: `Added ${refs.length} photo(s) to "${found.name}".` };
}
