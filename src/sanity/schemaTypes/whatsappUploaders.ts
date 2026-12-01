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
    defineField({
      name: "groups",
      title: "Allowed groups",
      description: "Everyone in these WhatsApp groups can add, change and delete, with no need to list their numbers. Only add a group whose members you trust. Find a group's ID in the webhook's recent logs, or ask the developer. Changes apply after you Publish.",
      type: "array",
      of: [
        defineArrayMember({
          name: "group",
          type: "object",
          fields: [
            defineField({ name: "name", title: "Group name", type: "string", validation: (r) => r.required() }),
            defineField({
              name: "chatId",
              title: "Group ID",
              type: "string",
              description: "Looks like 120363431390196791@g.us",
              validation: (r) => r.required().regex(/^\d{10,}(@g\.us)?$/, { name: "group ID, e.g. 120363431390196791@g.us" }),
            }),
            defineField({ name: "active", title: "Allowed", description: "Turn off to pause this group without deleting it.", type: "boolean", initialValue: true }),
          ],
          preview: {
            select: { title: "name", chatId: "chatId", active: "active" },
            prepare: ({ title, chatId, active }) => ({ title, subtitle: active === false ? `${chatId} · paused` : chatId }),
          },
        }),
      ],
    }),
  ],
  preview: { prepare: () => ({ title: "WhatsApp uploaders" }) },
});
