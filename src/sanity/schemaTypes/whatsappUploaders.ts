import { defineArrayMember, defineField, defineType } from "sanity";
import { normalizePhone } from "@/lib/whatsappUploaders";

/**
 * The phone numbers allowed to add, update and delete vehicles and drivers by WhatsApp
 * (src/app/api/whatsapp/webhook). One document under a private ID (lib/whatsappUploaders.ts).
 */
export const whatsappUploaders = defineType({
  name: "whatsappUploaders",
  title: "WhatsApp uploaders",
  type: "document",
  fields: [
    defineField({
      name: "uploaders",
      title: "Approved numbers",
      description: "Only these WhatsApp numbers can add, change or delete vehicles and drivers. They post in a WhatsApp group the Green API number is in. Changes apply after you Publish.",
      type: "array",
      of: [
        defineArrayMember({
          name: "uploader",
          type: "object",
          fields: [
            defineField({ name: "name", title: "Name", type: "string", validation: (r) => r.required() }),
            defineField({
              name: "phone",
              title: "WhatsApp number",
              type: "string",
              description: "With country code, e.g. +91 98765 43210. A 10-digit number is taken as Indian (+91).",
              validation: (r) =>
                r.required().custom((v?: string) => {
                  if (!v) return true;
                  if (/[^\d\s+()-]/.test(v)) return "Use digits only, with an optional + and spaces";
                  const n = normalizePhone(v).length;
                  return n >= 11 && n <= 15 ? true : "Enter the full number, e.g. +91 98765 43210";
                }),
            }),
            defineField({ name: "active", title: "Can upload", description: "Turn off to pause this number without deleting it.", type: "boolean", initialValue: true }),
          ],
          preview: {
            select: { title: "name", phone: "phone", active: "active" },
            prepare: ({ title, phone, active }) => ({ title, subtitle: active === false ? `${phone} · paused` : phone }),
          },
        }),
      ],
    }),
  ],
  preview: { prepare: () => ({ title: "WhatsApp uploaders" }) },
});
