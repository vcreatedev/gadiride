import { specPresets } from "@/sanity/vehicleForm";

/**
 * Reads a WhatsApp post written as "Key: value" lines, e.g.
 *
 *   Name: Maruti Swift          Action: add (default) | update | delete
 *   Type: hatchback             Kind: vehicle (default) | driver
 *   Price: 1499                 Location / Area / Pincode, Summary, Options, ...
 *   Seats: 5                    any specification from the vehicle form (Fuel, Mileage, Payload...)
 *
 * A driver post is recognised by Kind: driver, "Action: add driver", or any driver-only key.
 */
export type Action = "add" | "update" | "delete";
export type Kind = "vehicle" | "driver" | "trip";

export type Parsed = {
  action: Action;
  kind: Kind;
  name: string;
  rename?: string;
  /** Registration number, capitals and digits only. Never shown on the website. */
  vehicleNo?: string;
  type?: string;
  location?: string;
  area?: string;
  pincode?: string;
  pricePerDay?: number;
  summary?: string;
  options?: string[];
  specs?: { label: string; value: string }[];
  whatsappNumber?: string;
  phone?: string;
  featured?: boolean;
  available?: boolean;
  experience?: number;
  licence?: string;
  duty?: string;
  drives?: string[];
  languages?: string[];
  verified?: boolean;
  /** ISO times (India), from "Live from" / "Live until" / "Days" */
  liveFrom?: string;
  liveUntil?: string;
  days?: number;
  trip?: { from: string; to: string; via?: string[]; date?: string; time?: string; newVehicleNo?: string; whatsapp?: string; driverPhone?: string; newDate?: string; newTime?: string; full?: boolean; car?: string; seats?: number; pricePerSeat?: number; notes?: string };
};

const ALIASES: Record<string, string> = {
  action: "action", cmd: "action", command: "action",
  kind: "kind", for: "kind",
  vehicleno: "vehicleno", vehiclenumber: "vehicleno", regno: "vehicleno", registration: "vehicleno", registrationno: "vehicleno", plate: "vehicleno", plateno: "vehicleno", numberplate: "vehicleno", carno: "vehicleno",
  name: "name", title: "name", vehicle: "name", vehiclename: "name", drivername: "drivername", driverphone: "driverphone",
  livefrom: "livefrom", showfrom: "livefrom", startdate: "livefrom", start: "livefrom",
  liveuntil: "liveuntil", showuntil: "liveuntil", enddate: "liveuntil", end: "liveuntil", until: "liveuntil", expires: "liveuntil",
  days: "days", duration: "days",
  newvehicleno: "newvehicleno", newvehiclenumber: "newvehicleno", newdate: "newdate", newtime: "newtime", fullybooked: "fullybooked", full: "fullybooked", soldout: "fullybooked",
  car: "car", route: "route", from: "from", to: "to", stops: "stops", via: "stops", date: "date", time: "time", seatsleft: "seatsleft", priceperseat: "priceperseat", notes: "notes", note: "notes",
  rename: "rename", newname: "rename",
  type: "type", vehicletype: "type",
  location: "location", city: "location",
  area: "area", locality: "area",
  pincode: "pincode", pin: "pincode", zip: "pincode",
  price: "price", rate: "price", priceperday: "price", perday: "price", cost: "price",
  summary: "summary", description: "summary", desc: "summary", details: "summary", about: "summary",
  options: "options", option: "options",
  specs: "specs", specifications: "specs",
  whatsapp: "whatsapp", whatsappnumber: "whatsapp", whatsappno: "whatsapp", wa: "whatsapp",
  phone: "phone", mobile: "phone", call: "phone", phoneno: "phone", mobileno: "phone", mobilenumber: "phone", phonenumber: "phone",
  contact: "contact", contactno: "contact", number: "contact",
  featured: "featured", popular: "featured",
  available: "available", show: "available", visible: "available", live: "available",
  experience: "experience", exp: "experience",
  licence: "licence", license: "licence",
  duty: "duty",
  drives: "drives",
  languages: "languages", language: "languages",
  verified: "verified",
};
const DRIVER_ONLY = ["experience", "licence", "duty", "drives", "languages", "verified"];
const keyOf = (s: string) => s.toLowerCase().replace(/\s+/g, "");
// The vehicle form's specification labels, each usable as its own line ("Seats: 5", "Fuel use: 5 l/hour")
const SPEC_LABELS = new Map(specPresets(undefined).map((p) => [keyOf(p.label), p.label]));

const list = (v?: string) => (v ? v.split(/[,;]/).map((s) => s.trim()).filter(Boolean) : undefined);
const num = (v?: string) => {
  const m = v?.match(/\d[\d,]*(\.\d+)?/);
  return m ? Number(m[0].replace(/,/g, "")) : undefined;
};
const flag = (v?: string) => {
  if (v === undefined) return undefined;
  return !/^(no|false|0|off|hide|hidden|n)$/i.test(v.trim());
};

/** "25-11-2026", "25/11/26" or "2026-11-25" -> "2026-11-25" */
function isoDate(v?: string) {
  const m = v?.match(/(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})/);
  if (!m) return undefined;
  const [a, b, c] = m.slice(1);
  const [y, mo, d] = a.length === 4 ? [a, b, c] : [c.length === 2 ? `20${c}` : c, b, a];
  return `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
}
/** "05-12-2026" or "05-12-2026 6:00 PM" -> India time; a date alone means the start (or, for an end, the end) of that day */
function whenIst(v: string | undefined, end: boolean) {
  const d = isoDate(v);
  if (!v || !d) return undefined;
  const rest = v.replace(/(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})/, "");
  return `${d}T${/\d/.test(rest) ? hhmm(rest) : end ? "23:59" : "00:00"}:00+05:30`;
}
/** "6:00 AM", "6 pm", "18:30" -> "HH:MM" */
function hhmm(v?: string) {
  const m = v?.match(/(\d{1,2})(?::(\d{2}))?\s*([ap]m)?/i);
  if (!m) return undefined;
  let h = Number(m[1]);
  if (m[3]) h = (h % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0);
  return `${String(h).padStart(2, "0")}:${m[2] ?? "00"}`;
}

/** How a post names its vehicle: by number when it has one (a name can be shared), else by name. "#" marks a number. */
export const refOf = (p: Pick<Parsed, "kind" | "name" | "vehicleNo">) => (p.kind === "vehicle" && p.vehicleNo ? `#${p.vehicleNo}` : p.name);

export function parseWhatsAppText(raw: string): Parsed {
  const lines = String(raw || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const data: Record<string, string> = {};
  const specLines: { label: string; value: string }[] = [];
  let current: string | null = null;

  for (const line of lines) {
    // A note in brackets (e.g. "(Photos: optional...)") is for the reader: skipped, and it ends the field above
    if (/^[([#*-]/.test(line)) {
      current = null;
      continue;
    }
    const m = line.match(/^([A-Za-z\s]+)[:\-=]\s*(.*)$/);
    const key = m && ALIASES[keyOf(m[1])];
    const spec = m && SPEC_LABELS.get(keyOf(m[1]));
    if (m && key) {
      current = key;
      if (m[2].trim()) data[key] = m[2].trim(); // a blank line in a template means "not given"
    } else if (m && spec) {
      current = null;
      if (m[2].trim()) specLines.push({ label: spec, value: m[2].trim() });
    } else if (current && data[current]) {
      data[current] += ` ${line}`; // a value continued on the next line
    }
  }

  const rawAction = (data.action || "").toLowerCase();
  const action: Action = /del|remove/.test(rawAction) ? "delete" : /update|edit|change/.test(rawAction) ? "update" : "add";
  const isTrip = /trip/i.test(data.kind || "") || /trip/.test(rawAction) || "route" in data || ("from" in data && "to" in data);
  const kind: Kind = isTrip ? "trip" :
    /driver/i.test(data.kind || "") || /driver/.test(rawAction) || DRIVER_ONLY.some((k) => k in data) ? "driver" : "vehicle";

  // "Maruti Swift" alone on the first line names a new vehicle
  let name = data.name || (kind === "driver" ? data.drivername : "") || "";
  if (kind === "trip") name = "";
  if (!name && action === "add" && lines[0] && !/[:=]/.test(lines[0]) && lines[0].length < 80) name = lines[0];

  // "Specs: Seats=5, Bonnet=Long" still works, for labels that are not in the form's list
  const specs = [
    ...(list(data.specs) ?? [])
      .map((s) => s.split(/\s*=\s*/))
      .filter((p) => p.length === 2 && p[0] && p[1])
      .map(([label, value]) => ({ label, value })),
    ...specLines,
  ];

  const [rf, rt] = (data.route || "").split(/\s*(?:→|->|=>|\bto\b|-)\s*/i);
  const from = (data.from || rf || "").trim(), to = (data.to || rt || "").trim();
  const trip = kind === "trip" ? {
    from, to, via: list(data.stops), date: isoDate(data.date), time: hhmm(data.time), whatsapp: data.whatsapp ?? data.contact ?? data.phone, driverPhone: data.driverphone, newVehicleNo: data.newvehicleno?.toUpperCase().replace(/[^A-Z0-9]/g, "") || undefined, newDate: isoDate(data.newdate), newTime: hhmm(data.newtime), full: flag(data.fullybooked), car: data.car?.replace(/\(.*$/, "").trim(),
    seats: num(data.seatsleft), pricePerSeat: num(data.priceperseat),
    notes: [data.notes, data.drivername && `Driver: ${data.drivername}`, data.driverphone && `Phone: ${data.driverphone}`].filter(Boolean).join(". ") || undefined,
  } : undefined;
  if (trip) name = `${from} to ${to}${trip.date ? ` on ${trip.date}` : ""}`;

  return {
    action, kind, name: name.trim(), trip,
    liveFrom: whenIst(data.livefrom, false), liveUntil: whenIst(data.liveuntil, true), days: num(data.days),
    rename: data.rename, vehicleNo: data.vehicleno?.toUpperCase().replace(/[^A-Z0-9]/g, "") || undefined, type: data.type?.trim(),
    location: data.location?.trim(), area: data.area, pincode: data.pincode?.replace(/\s/g, ""),
    pricePerDay: num(data.price), summary: data.summary,
    options: list(data.options), specs: specs.length ? specs : undefined,
    // One number given = used for both; none = left empty, so the site's numbers apply
    whatsappNumber: data.whatsapp ?? data.contact ?? data.phone, phone: data.phone ?? data.contact ?? data.whatsapp,
    featured: flag(data.featured), available: flag(data.available),
    experience: num(data.experience), licence: data.licence, duty: data.duty,
    drives: list(data.drives), languages: list(data.languages), verified: flag(data.verified),
  };
}
