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
export type Kind = "vehicle" | "driver";

export type Parsed = {
  action: Action;
  kind: Kind;
  name: string;
  rename?: string;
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
};

const ALIASES: Record<string, string> = {
  action: "action", cmd: "action", command: "action",
  kind: "kind", for: "kind",
  name: "name", title: "name", vehicle: "name", car: "name", vehiclename: "name", drivername: "name",
  rename: "rename", newname: "rename",
  type: "type", vehicletype: "type",
  location: "location", city: "location",
  area: "area", locality: "area",
  pincode: "pincode", pin: "pincode", zip: "pincode",
  price: "price", rate: "price", priceperday: "price", perday: "price", cost: "price",
  summary: "summary", description: "summary", desc: "summary", details: "summary", about: "summary",
  options: "options", option: "options",
  specs: "specs", specifications: "specs",
  whatsapp: "whatsapp", whatsappnumber: "whatsapp",
  phone: "phone", mobile: "phone", call: "phone",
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

export function parseWhatsAppText(raw: string): Parsed {
  const lines = String(raw || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const data: Record<string, string> = {};
  const specLines: { label: string; value: string }[] = [];
  let current: string | null = null;

  for (const line of lines) {
    const m = line.match(/^([A-Za-z\s]+)[:\-=]\s*(.*)$/);
    const key = m && ALIASES[keyOf(m[1])];
    const spec = m && SPEC_LABELS.get(keyOf(m[1]));
    if (m && key) {
      current = key;
      data[key] = m[2].trim();
    } else if (m && spec) {
      current = null;
      if (m[2].trim()) specLines.push({ label: spec, value: m[2].trim() });
    } else if (current && data[current]) {
      data[current] += ` ${line}`; // a value continued on the next line
    }
  }

  const rawAction = (data.action || "").toLowerCase();
  const action: Action = /del|remove/.test(rawAction) ? "delete" : /update|edit|change/.test(rawAction) ? "update" : "add";
  const kind: Kind =
    /driver/i.test(data.kind || "") || /driver/.test(rawAction) || DRIVER_ONLY.some((k) => k in data) ? "driver" : "vehicle";

  // "Maruti Swift" alone on the first line names a new vehicle
  let name = data.name || "";
  if (!name && action === "add" && lines[0] && !/[:=]/.test(lines[0]) && lines[0].length < 80) name = lines[0];

  // "Specs: Seats=5, Bonnet=Long" still works, for labels that are not in the form's list
  const specs = [
    ...(list(data.specs) ?? [])
      .map((s) => s.split(/\s*=\s*/))
      .filter((p) => p.length === 2 && p[0] && p[1])
      .map(([label, value]) => ({ label, value })),
    ...specLines,
  ];

  return {
    action, kind, name: name.trim(),
    rename: data.rename, type: data.type?.trim(),
    location: data.location?.trim(), area: data.area, pincode: data.pincode?.replace(/\s/g, ""),
    pricePerDay: num(data.price), summary: data.summary,
    options: list(data.options), specs: specs.length ? specs : undefined,
    whatsappNumber: data.whatsapp, phone: data.phone,
    featured: flag(data.featured), available: flag(data.available),
    experience: num(data.experience), licence: data.licence, duty: data.duty,
    drives: list(data.drives), languages: list(data.languages), verified: flag(data.verified),
  };
}
