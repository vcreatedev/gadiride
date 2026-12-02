# Gadiride

Vehicle rental website for cars, passenger vehicles, logistics vehicles and heavy equipment. Booking requests are sent through WhatsApp. Vehicles, FAQs, career roles and business details are managed in an admin panel (Sanity Studio) at `/admin`.

## Quick start

```bash
npm install
cp .env.example .env.local   # uses the development dataset
npm run dev                  # http://localhost:3000  (admin: http://localhost:3000/admin)
npm run build && npm start   # production build
```

The site works without Sanity content: anything missing falls back to the built-in defaults.

## Stack

- Next.js 15 (App Router, server build with ISR)
- Sanity v4 (embedded Studio at `/admin`, content via `next-sanity`)
- TypeScript, Tailwind CSS
- GSAP + ScrollTrigger, Lenis
- Radix (accordion, dialog), react-hook-form + zod, lucide-react

## Admin (Sanity)

Everything a visitor reads or sees is editable at `/admin`:

| Studio section | Controls |
|---|---|
| **Vehicles** | Every vehicle: name, group, type, main photo, extra photos, photo framing/background/zoom, specs, options, price, featured, show/hide, order |
| **Catalog → Vehicle types** | Types (Hatchback, SUV, Bus…): name, group, photo, animation style. New types appear in filters, "Pick a style", "Meet the fleet" and the booking forms |
| **Catalog → Vehicle groups** | Names, short names and descriptions of the 4 groups (the set itself is fixed: forms and animations depend on it) |
| **Catalog → Services** | Service sections: text, bullet points, button, form, photo |
| **Pages → Home page** | Every home section: hero, headings, story chapters, promo cards, reasons, steps, corporate, careers, final CTA, SEO |
| **Pages → Vehicles / Services / Corporate / Careers / About / Contact / FAQ / 404** | All page headings, intros, labels, SEO title, description and share image |
| **FAQs, Customer reviews, Career roles** | Lists (reviews are hidden until you add one) |
| **Site settings** | WhatsApp, phone, email, address, cities, social links, logo, footer text, share image, show prices, intro animation |

Headings ending in `.` or `?` show that character in brand orange. Any empty field falls back to the built-in text in `src/content/defaults.ts`, so the site never shows blanks.

Not in Sanity on purpose: the animated SVG vehicle drawings (code), booking form fields and validation (`src/data/forms.ts`).

### Search, drivers and vehicle partners

- The home search card has five tabs: Cars, Passenger, Trucks, Heavy equipment and **Drivers**. **Search** opens `/search/` with vehicles that fit the trip (car type, with or without driver, seats, payload, operator), then other options in the same group. Each result has **Request this…**, which sends the trip details plus that vehicle on WhatsApp.
- Matching uses each vehicle's **Specifications** (for example `Seats: 7`, `Payload: Up to 7 t`) and **Options** (`With driver`, `Self drive`, `With operator`). Fill these in so searches match well.
- **Drivers** come from the **Drivers** list in the Studio. Only real profiles are shown; drivers in the customer's pickup city come first. With no profiles, customers get a "Request a driver" button.
- **Attach your vehicle** (`/partner/`) lets owners send their car, bus, truck or machine details on WhatsApp. Nothing is listed until your team verifies it and adds it under **Vehicles**.
- Search page and partner page text is editable under **Pages**.

### Two datasets: development and production

| Where | Dataset | Studio workspace |
|---|---|---|
| Your computer (`npm run dev`) | `development` | `/admin` (labelled **Development**) |
| Vercel **Preview** deployments | `development` | |
| Vercel **Production** | `production` | `/admin` on gadiride.com (labelled **Production**) |

The dataset is chosen by `NEXT_PUBLIC_SANITY_DATASET`. Edits in the DEV workspace never reach the live site. Whenever the site is showing development data, a yellow **DEV DATA** badge appears in the bottom-left corner.

**One-time setup** (from the project folder):

```bash
npx sanity login
npx sanity dataset create development --visibility public
npx sanity cors add http://localhost:3000 --credentials
npx sanity cors add https://YOUR-DOMAIN --credentials
npm run seed:dev        # fills development with all current text and photos
npm run seed:prod       # same for production (only creates what is missing)
```

In **Vercel → Settings → Environment Variables**:

| Variable | Production | Preview | Development |
|---|---|---|---|
| `NEXT_PUBLIC_SANITY_PROJECT_ID` | `imd3p4ax` | `imd3p4ax` | `imd3p4ax` |
| `NEXT_PUBLIC_SANITY_DATASET` | `production` | `development` | `development` |

**Day-to-day workflow**

1. Try changes at `localhost:3000/admin` or `dev.gadiride.com/admin` (development dataset) and check them there.
2. When happy, make the same edit at `gadiride.com/admin` (production dataset).
3. To reset development to a copy of live: `npm run data:prod-to-dev` (overwrites development).

The seed scripts never overwrite existing documents, so they are safe to re-run.

### Instant updates

Published changes appear within **60 seconds**. For instant updates, set `SANITY_REVALIDATE_SECRET` in Vercel (Production) and add a webhook in sanity.io/manage → API → Webhooks:

- URL: `https://YOUR-DOMAIN/api/revalidate`
- Dataset: `production`
- Trigger on: Create, Update, Delete
- Secret: the same value as `SANITY_REVALIDATE_SECRET`

### Photo tips

- Upload large originals (1600 px wide or more). The site serves resized AVIF/WebP automatically.
- **Fill the frame** (default) suits normal photos: click the crop icon and drag the hotspot onto the vehicle so it stays centred on every card size.
- **Show the whole vehicle** suits cut-out PNGs; pick a card background and use **Zoom** if it looks small.
- Add interior and boot shots under **More photos**; they appear as thumbnails on the vehicle page.

## Brand and theme

The theme comes from the Gadiride logo (`public/brand/gadiride-logo.webp`):

| Token | Value | Use |
|---|---|---|
| `brand-gradient` | `#FDB022 → #F47A16 → #E8540C` | Primary buttons, wordmark, accents |
| `brand-500` / `600` / `700` | `#F47A16` / `#E35E0B` / `#B9470A` | Accents, hover, text on white |
| `taxi` | `#FFC20E` | Highlight cards, checker motif |
| `ink-900` | `#16161A` | Text, dark sections |
| Font `font-brand` / `font-head` | Fredoka | Wordmark and card titles |

The header and footer use `src/components/Logo.tsx` (live text and SVG, works on dark and light backgrounds). The favicon is `src/app/icon.svg`. The social share image is `public/brand/og.jpg`.

## Project layout

```
src/app/(site)/        public pages (shared header/footer via SiteShell)
src/app/admin/          embedded Sanity Studio
src/app/api/revalidate Sanity webhook → cache refresh
src/sanity/            client, schemas, Studio desk structure
src/lib/content.ts     all content reads (one cached Sanity query, merged over defaults)
src/content/defaults.ts default text for every section (fallback + seed source)
scripts/seed.ts        fills a dataset with the current text and photos
src/data/              fixed groups/types, forms, services, sample content
sanity.config.ts       Studio config
```

## Pages

| Route | Content |
|---|---|
| `/` | Homepage |
| `/vehicles/` | Filterable listing across all groups |
| `/vehicles/[group]/` | Group page with filters and quote form |
| `/vehicle/[slug]/` | Vehicle detail with quote form (new vehicles from the admin render on first visit) |
| `/services/`, `/corporate/`, `/careers/`, `/about/`, `/contact/`, `/faq/` | Supporting pages |
| `/search/` | Search results (vehicles or drivers for the entered trip) |
| `/partner/` | Attach your vehicle |
| `/admin/` | Admin |

## Still needed from the client

- Real WhatsApp number, phone, email and address (enter them in **Site settings**).
- The real fleet with photos (enter it in **Vehicles**).
- Confirmed company details for `/about/` (history, registration). Nothing there should be invented.
- Verified customer reviews, if a testimonials section is wanted.

## Not built

- Online payments, user accounts, live inventory or instant booking confirmation. All enquiries go to WhatsApp.

## WhatsApp uploads

Approved people add, change and delete vehicles and drivers by posting in a WhatsApp group the [Green API](https://green-api.com) number is in. Set `SANITY_API_WRITE_TOKEN` and `WHATSAPP_WEBHOOK_TOKEN` (see `.env.example`), point Green API's webhook URL at `https://<domain>/api/whatsapp/webhook` with `webhookUrlToken` set to the same token, and add the allowed numbers in the admin → **WhatsApp uploaders**.

Post "Key: value" lines, with photos in the same post or sent just before or after it:

```
Name: Maruti Swift          (add is the default)
Type: hatchback             (an ID or name from Catalog setup → All vehicle types; sets the group)
Price: 1499
Location: Hyderabad
Area: Ameerpet
Pincode: 500016
Description: Easy to drive and park.
Options: Self drive, With driver
Seats: 5
Transmission: Manual
Fuel: Petrol
Mileage: 20 km/l
```

- **Specifications**: one line each, using the labels from the vehicle form's specification list (Seats, Fuel, Transmission, Mileage, AC, Boot space, Airbags, Model year, Luggage, Use, Pushback seats, Payload, Body, Deck, Length, Work, Billing, Operator, Bucket size, Fuel use). Any other label: `Specs: Label=Value, Label=Value`. A new vehicle starts with its group's usual rows and sample description, like one added in the admin.
- **Update**: `Action: update`, the vehicle's `Name`, then only the lines to change (`Rename: New name` to rename). A specification line changes that row and leaves the others. Photos sent with it are added to the vehicle's photos.
- **Delete**: `Action: delete` and `Name`.
- **Hide / show**: `Show: no` or `Show: yes`. `Featured: yes` puts it in "Popular right now".
- **Drivers**: add `Kind: driver` (or `Action: add driver`), then `Name`, `Location`, `Area`, `Pincode`, `Experience`, `Licence`, `Duty`, `Drives`, `Languages`, `About`, `Verified`. One photo sets the face photo.
- **Today trips**: `Route: Hyderabad → Vijayawada`, `Stops: Suryapet, Kodad`, `Date: 02-12-2026`, `Time: 6:00 AM`, `Vehicle no: AP09AB1234` (the car on the trip: required, and the car must already have this number), `Seats left: 4`, `Price per seat: 600`, and optionally `Driver name`, `Driver phone` (saved in the trip's notes), `Notes`, `Show from`, `Show until`. Update one with `Action: update`, its `Route`, `Date` and `Vehicle no` (and `Time` if the car has several that day), then only the lines to change: `Seats left`, `Price per seat`, `Stops`, `Notes`, `Driver name`, `Driver phone`, `Show from`, `Show until`, `Show: no`, `Fully booked: yes`, `New date`, `New time`, `New vehicle no` (to change the car). Delete one with `Action: delete`, `Route`, `Date` and `Vehicle no`. Write places in English, like the cities in the admin, so searches match.
- **Photos and details timing**: photos sent first wait **2 minutes** for their details (and the reverse). Details sent with no photo wait about 20 seconds for photos, then the item is made anyway with the fallback photo: a vehicle shows its vehicle type's photo, a driver shows initials, a trip uses its car's photo. Photos sent shortly after (within about 20 seconds) are still added.
- **Schedule (vehicles and trips)**: `Live from: 05-12-2026` (or `05-12-2026 9:30 AM`) and `Live until: 10-12-2026` (a date alone means the end of that day), or `Days: 7` to show it for 7 days from `Live from` (or from now). Also `Show from`, `Show until`, `Start date`, `End date`. India time. For a trip, `Live until` is "Show until" (default: when the trip starts). Drivers cannot be scheduled; use `Show: no` to hide one. To clear a schedule, use the admin.
- **Numbers (vehicles)**: `WhatsApp: 98765 43210` and `Phone: 91 91234 56789` (also `WhatsApp no`, `Mobile no`). Give only one and it is used for both; give none and the site's numbers from Site settings apply. A 10-digit number, or with the country code; anything else is rejected. `Contact:` sets both.
- **Vehicle number (private)**: `Vehicle no: AP09AB1234` (spaces and dashes are ignored, 6 to 12 letters and digits; also `Reg no`, `Plate`). It is saved on the vehicle but never shown on the website; the admin has a "Vehicle number (private)" box. With a number, a post finds the vehicle by it: the same number again updates that vehicle instead of adding a second one, and `Action: delete` or `update` works with just `Vehicle no:` (no Name needed). Two vehicles can share a name if their numbers differ. Without a number, posts find a vehicle by name, and if several vehicles share that name the post is refused until it gives the number. To give an existing vehicle its number: `Action: update`, its `Name`, and `Vehicle no:` (only works for vehicles without a number yet).
- **Allowed groups**: instead of listing each person's number, add a group under admin → WhatsApp uploaders → **Allowed groups** (name + group ID like `120363431390196791@g.us`). Everyone in that group can add, change and delete. Only use a group whose members you trust, because their posts change the live site. Numbers listed under **Approved numbers** still work in any chat. The group ID shows in the webhook's recent logs (GET with the webhook token) after anyone posts.
- **Vehicle no is required for vehicles**: every add, update and delete of a vehicle needs a `Vehicle no:` line, or the post is refused. Vehicles added before this have no number: give one with `Action: update`, `Name:` and `Vehicle no:`, then use the number from then on. The admin box stays optional so older vehicles still save.
- **Trip photo**: send one photo with a trip post (same rules as vehicles: with the details as the caption, or just before them) and it is saved as the trip's photo and shown on the trip's card and page. Without one the car's photo shows. A photo sent with a trip update replaces the trip's photo. Trip adds wait about 20 seconds for a photo before being made without one.
- **One-message trip for a car with no number yet**: add `Car: Toyota Innova Crysta` to the trip post. If no car has that `Vehicle no`, the named car (which must be on the site, without a number, and the only match) gets it and the trip is added. After that the `Vehicle no` alone is enough.
- **Booking number for a trip**: "Book a seat" opens WhatsApp to the post's `WhatsApp:` number, else the car's WhatsApp number, else the site's number. The number is visible to visitors.
