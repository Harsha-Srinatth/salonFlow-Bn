// Uploads the reference service photos to Cloudinary and attaches them to their services.
//
//   node scripts/attach-service-photos.mjs local            # dry run (no uploads, no writes)
//   node scripts/attach-service-photos.mjs local --apply
//   node scripts/attach-service-photos.mjs neon --apply
//
// Photos are read from ~/OneDrive/Pictures/sahasra-services (override with --dir <folder>).
// Safe to re-run: uploads reuse a fixed Cloudinary public id, and a service keeps any photos and
// tags it already has. It also gives the two haircut services their named options (see OPTIONS).
import { existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { v2 as cloudinary } from "cloudinary"
import dotenv from "dotenv"
import pg from "pg"

const here = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.join(here, "..", ".env") })

const target = process.argv[2]
const apply = process.argv.includes("--apply")
const dirFlag = process.argv.indexOf("--dir")
const photoDir = dirFlag > -1 ? process.argv[dirFlag + 1] : path.join(os.homedir(), "OneDrive", "Pictures", "sahasra-services")
const urls = { local: process.env.DATABASE_URL, neon: process.env.DATABASE_URL_FOR_NEON }
if (!urls[target]) {
  console.error("usage: node scripts/attach-service-photos.mjs <local|neon> [--apply] [--dir <folder>]")
  process.exit(1)
}

// file (relative to the photo folder), Cloudinary id, service name, who it is for, which option it shows
const PHOTOS = [
  ["Mens/hair-1.png", "mens-trim-u-cut", "Classic Hair Cut", "MEN", "Trim U-Cut"],
  ["Mens/hair-2.png", "mens-straight-cut", "Classic Hair Cut", "MEN", "Straight Cut"],
  ["Mens/hair-5.png", "mens-fringe-cut", "Classic Hair Cut", "MEN", "Fringe Cut"],
  ["Mens/hair-3.png", "mens-layer-cut", "Advance Hair Cut", "MEN", "Layer Cut"],
  ["Mens/hair-4.png", "mens-creative-cut", "Advance Hair Cut", "MEN", "Creative Cut"],
  ["Womens/layer-cut-before-after-1.png", "womens-layer-cut-before-after", "Advance Hair Cut", "WOMEN", "Layer Cut"],
  ["Mens/h-wash-1.png", "mens-hair-wash-1", "Hair Wash", "MEN", null],
  ["Mens/h-wash-2.png", "mens-hair-wash-2", "Hair Wash", "MEN", null],
  ["Mens/blow-dry-1.png", "mens-blow-dry", "Blow Dry", "MEN", null],
  ["Womens/before-after-blow-dry-1.png", "womens-blow-dry-before-after", "Blow Dry", "WOMEN", null],
  ["kids/Male-Kid-Hair-cut-1.png", "kids-boy-hair-cut", "Kids Cut", "BOY", null],
  ["kids/Female-kid-hair-cut.png", "kids-girl-hair-cut", "Kids Cut", "GIRL", null],
]

// Named options for the haircut services, so each cut can be chosen (and photographed) on its own.
// Prices are the menu's: the split options keep the price of the line they came from.
const OPTIONS = {
  "Classic Hair Cut": [
    { name: "Trim U-Cut", price: 450, memberPrice: 400, duration: 30 },
    { name: "Straight Cut", price: 450, memberPrice: 400, duration: 30 },
    { name: "Fringe Cut", price: 250, memberPrice: null, duration: 30 },
  ],
  "Advance Hair Cut": [
    { name: "Layer Cut", price: 1200, memberPrice: 1100, duration: 30 },
    { name: "Creative Cut", price: 1200, memberPrice: 1100, duration: 30 },
  ],
}

// The live (Neon) catalog was edited by the salon after seeding: Classic / Advance Hair Cut, Blow Dry
// and Kids Cut are hidden there and Hair Wash is split by audience. There the five cuts are options
// of the men's "Hair Cut" service at its current price (member price and duration are kept from the
// service), and photos for hidden services are left out until those services are shown again.
const NEON_CUTS = ["Trim U-Cut", "Straight Cut", "Fringe Cut", "Layer Cut", "Creative Cut"]
const NEON_PHOTOS = PHOTOS.filter(p => p[3] === "MEN" && (p[4] || p[2] === "Hair Wash")).map(([file, id, , audience, variant]) => [file, id, variant ? "Hair Cut" : "Hair Wash For Men", audience, variant])
const NEON_OPTIONS = { "Hair Cut": NEON_CUTS.map(name => ({ name, price: 250 })) }
const photosPlan = target === "neon" ? NEON_PHOTOS : PHOTOS
const optionsPlan = target === "neon" ? NEON_OPTIONS : OPTIONS

const missing = photosPlan.filter(([file]) => !existsSync(path.join(photoDir, file)))
if (missing.length) {
  console.error("Missing photo files:\n" + missing.map(([file]) => "  " + path.join(photoDir, file)).join("\n"))
  process.exit(1)
}

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
})
const FOLDER = "sahasra/services/reference"

async function upload(file, id) {
  const publicId = `${FOLDER}/${id}`
  try {
    return (await cloudinary.api.resource(publicId)).secure_url
  } catch (error) {
    if ((error?.error?.http_code ?? error?.http_code) !== 404) throw error
  }
  const uploaded = await cloudinary.uploader.upload(path.join(photoDir, file), { public_id: id, folder: FOLDER, resource_type: "image", overwrite: false, timeout: 120_000 })
  return uploaded.secure_url
}

const client = new pg.Client({ connectionString: urls[target] })
await client.connect()
const dbName = (await client.query("select current_database() as d")).rows[0].d
console.log(`target=${target} database=${dbName} apply=${apply} photos=${photoDir}`)

try {
  const names = [...new Set(photosPlan.map(p => p[2]))]
  const { rows } = await client.query("SELECT id, name, base_price, member_price, variants_json FROM service_catalog WHERE name = ANY($1)", [names])
  const notFound = names.filter(n => !rows.some(r => r.name === n))
  if (notFound.length) throw new Error("services not found: " + notFound.join(", "))

  for (const name of names) console.log(`${name}: ${photosPlan.filter(p => p[2] === name).map(p => `${p[1]} [${p[3]}${p[4] ? ", " + p[4] : ""}]`).join("; ")}`)
  for (const [name, options] of Object.entries(optionsPlan)) console.log(`${name} options -> ${options.map(o => `${o.name} ${o.price}/${o.memberPrice ?? "NA"}`).join(", ")}`)
  if (!apply) {
    console.log("dry run: nothing uploaded or written.")
    process.exit(0)
  }

  const uploaded = []
  for (const [file, id, service, audience, variant] of photosPlan) {
    const url = await upload(file, id)
    uploaded.push({ url, service, audience, variant })
    console.log("uploaded", id, "->", url)
  }

  await client.query("BEGIN")
  await client.query("ALTER TABLE service_catalog ADD COLUMN IF NOT EXISTS photo_meta_json JSONB NOT NULL DEFAULT '{}'::jsonb")
  for (const name of names) {
    const row = (await client.query("SELECT id, image_url, gallery_json, photo_meta_json, member_price, duration_minutes FROM service_catalog WHERE name = $1 FOR UPDATE", [name])).rows[0]
    const mine = uploaded.filter(p => p.service === name)
    const all = [row.image_url, ...(Array.isArray(row.gallery_json) ? row.gallery_json : []), ...mine.map(p => p.url)].filter((u, i, list) => u && list.indexOf(u) === i)
    const meta = { ...(row.photo_meta_json ?? {}) }
    for (const p of mine) meta[p.url] = { audience: p.audience, ...(p.variant ? { variant: p.variant } : {}) }
    // An option without its own member price or duration takes the service's current ones.
    const options = optionsPlan[name]?.map(o => ({ name: o.name, price: o.price, memberPrice: o.memberPrice !== undefined ? o.memberPrice : row.member_price == null ? null : Number(row.member_price), duration: o.duration ?? row.duration_minutes ?? 30 }))
    await client.query(
      `UPDATE service_catalog
          SET image_url = $2, gallery_json = $3::jsonb, photo_meta_json = $4::jsonb,
              variants_json = COALESCE($5::jsonb, variants_json),
              base_price = COALESCE($6, base_price),
              member_price = CASE WHEN $5::jsonb IS NULL THEN member_price ELSE NULL END,
              description = REPLACE(REPLACE(description, 'Fringe / Bongs option', 'Fringe Cut option'), 'The Fringe / Bongs', 'The Fringe Cut'),
              updated_at = NOW()
        WHERE id = $1`,
      [row.id, all[0], JSON.stringify(all.slice(1)), JSON.stringify(meta), options ? JSON.stringify(options) : null, options ? Math.min(...options.map(o => o.price)) : null]
    )
    console.log(`${name}: ${all.length} photo(s)${options ? `, ${options.length} options` : ""}`)
  }
  await client.query("COMMIT")
  console.log("done. Restart the backend (or wait a minute) for the cached catalog to refresh.")
} catch (error) {
  await client.query("ROLLBACK").catch(() => {})
  console.error("FAILED, rolled back:", error.message ?? error)
  process.exitCode = 1
} finally {
  await client.end()
}
