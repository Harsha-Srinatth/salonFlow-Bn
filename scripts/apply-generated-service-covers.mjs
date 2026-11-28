import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"
import dotenv from "dotenv"
import pg from "pg"
import { v2 as cloudinary } from "cloudinary"
import { buildServiceImageList, normalizeGallery, normalizePhotoMeta } from "../src/bookings/service-details.js"

dotenv.config({ path: new URL("../.env", import.meta.url) })
const [target, manifestFile, ...flags] = process.argv.slice(2)
const databaseKeys = { local: "DATABASE_URL", neon: "DATABASE_URL_FOR_NEON" }
const connectionString = process.env[databaseKeys[target]]
if (!connectionString || !manifestFile || flags.some(flag => flag !== "--apply")) {
  throw new Error("Usage: node scripts/apply-generated-service-covers.mjs <local|neon> <manifest.json> [--apply]")
}
const apply = flags.includes("--apply")
const manifest = JSON.parse(await readFile(manifestFile, "utf8"))
const rows = manifest[target]
if (!Array.isArray(rows) || rows.length === 0 || new Set(rows.map(row => row.id)).size !== rows.length) {
  throw new Error("The manifest must list each target service ID once")
}

const catalog = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 })
const catalogQuery = "SELECT id, name, category, target_gender, image_url, gallery_json, photo_meta_json, variants_json FROM service_catalog ORDER BY id"
const isMatch = (current, expected) => current?.name === expected.name &&
  current?.category === expected.category && current?.target_gender === expected.target_gender

const folder = "sahasra/services/generated"
const photoUrls = new Map()

async function uploadCover(filename, expectedHash) {
  if (photoUrls.has(filename)) return photoUrls.get(filename)
  const uploaded = await cloudinary.uploader.upload(filename, {
    folder,
    public_id: path.parse(filename).name + "-" + expectedHash.slice(0, 12),
    resource_type: "image",
    overwrite: false,
    timeout: 90_000,
  })
  const url = new URL(uploaded.secure_url)
  if (url.protocol !== "https:" || url.hostname !== "res.cloudinary.com" || !url.pathname.includes("/image/upload/")) {
    throw new Error("Cloudinary returned an unexpected delivery URL")
  }
  const preview = url.href.replace("/image/upload/", "/image/upload/f_auto,q_auto,w_192,h_192,c_fill,g_auto/")
  const delivery = await fetch(preview, { method: "HEAD", signal: AbortSignal.timeout(15_000) })
  if (!delivery.ok || !delivery.headers.get("content-type")?.startsWith("image/")) {
    throw new Error("Cloudinary delivery check failed for " + path.basename(filename))
  }
  photoUrls.set(filename, url.href)
  return url.href
}

await catalog.connect()
try {
  const initial = new Map((await catalog.query(catalogQuery)).rows.map(row => [row.id, row]))
  for (const expected of rows) {
    if (!isMatch(initial.get(expected.id), expected)) throw new Error("Catalog identity changed for " + expected.name)
  }

  function pendingPhotos(row, current) {
    if (!Array.isArray(row.photos) || !row.photos.length) throw new Error("No photos for " + row.name)
    const existing = buildServiceImageList(current.image_url, current.gallery_json)
    return row.photos.filter(photo => {
      if (!photo.variant) return !current.image_url?.trim()
      const suffix = "/" + folder + "/" + path.parse(photo.file).name + "-" + photo.sha256.slice(0, 12) + path.extname(photo.file)
      return !existing.some(url => url.endsWith(suffix) && current.photo_meta_json?.[url]?.variant === photo.variant)
    })
  }
  const pending = rows.map(row => ({ ...row, photos: pendingPhotos(row, initial.get(row.id)) }))
    .filter(row => row.photos.length)
  function validateOptions(row, current) {
    if (!isMatch(current, row)) throw new Error("Catalog identity changed for " + row.name)
    const variants = new Set((current.variants_json ?? []).map(option => option.name))
    for (const photo of row.photos) {
      if (photo.variant && !variants.has(photo.variant)) throw new Error("Unknown option for " + row.name + ": " + photo.variant)
    }
  }
  const planned = await Promise.all(pending.map(async row => {
    validateOptions(row, initial.get(row.id))
    const photos = await Promise.all(row.photos.map(async photo => {
      if (path.basename(photo.file) !== photo.file) throw new Error("Image filename must be relative to the manifest directory")
      const filename = path.join(path.dirname(manifestFile), photo.file)
      const hash = createHash("sha256").update(await readFile(filename)).digest("hex")
      if (hash !== photo.sha256) throw new Error("Image file changed for " + row.name)
      return { ...photo, filename, hash }
    }))
    return { ...row, photos }
  }))
  console.log(JSON.stringify({ target, apply, catalogServices: initial.size, manifestServices: rows.length, servicesToUpdate: planned.length }))
  if (apply && planned.length) {
    const [cloud_name, api_key, api_secret] = ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]
      .map(key => process.env[key]?.trim())
    if (!cloud_name || !api_key || !api_secret) throw new Error("Cloudinary is not configured")
    cloudinary.config({ cloud_name, api_key, api_secret, secure: true })
    const photosToUpload = planned.flatMap(row => row.photos)
    const uniqueFiles = [...new Map(photosToUpload.map(photo => [photo.filename, photo])).values()]
    for (let offset = 0; offset < uniqueFiles.length; offset += 4) {
      await Promise.all(uniqueFiles.slice(offset, offset + 4).map(photo => uploadCover(photo.filename, photo.hash)))
    }
    for (const photo of photosToUpload) photo.url = photoUrls.get(photo.filename)

    await catalog.query("BEGIN")
    const updated = []
    try {
      for (const row of planned.sort((a, b) => a.id.localeCompare(b.id))) {
        const current = (await catalog.query(
          "SELECT name, category, target_gender, image_url, gallery_json, photo_meta_json, variants_json FROM service_catalog WHERE id = $1 FOR UPDATE",
          [row.id],
        )).rows[0]
        validateOptions(row, current)
        const existing = buildServiceImageList(current.image_url?.trim(), current.gallery_json)
        const photos = row.photos.filter(photo => !current.image_url?.trim() || photo.variant)
        const images = [...new Set([current.image_url?.trim(), ...existing, ...photos.map(photo => photo.url)].filter(Boolean))]
        if (!current.image_url?.trim() && photos.length) {
          images.splice(images.indexOf(photos[0].url), 1)
          images.unshift(photos[0].url)
        }
        const gallery = normalizeGallery(images.slice(1))
        const tags = { ...current.photo_meta_json }
        for (const photo of photos) {
          if (photo.variant) tags[photo.url] = { ...tags[photo.url], variant: photo.variant }
        }
        const metadata = normalizePhotoMeta(tags, { images, variants: current.variants_json })
        const result = await catalog.query(
          `UPDATE service_catalog SET image_url = $2, gallery_json = $3::jsonb, photo_meta_json = $4::jsonb, updated_at = NOW()
           WHERE id = $1 AND (image_url IS DISTINCT FROM $2 OR gallery_json IS DISTINCT FROM $3::jsonb
             OR photo_meta_json IS DISTINCT FROM $4::jsonb) RETURNING id`,
          [row.id, images[0], JSON.stringify(gallery), JSON.stringify(metadata)],
        )
        if (result.rowCount) updated.push(row.id)

      }
      await catalog.query("COMMIT")
    } catch (error) {
      await catalog.query("ROLLBACK")
      throw error
    }
    const confirmed = (await catalog.query(catalogQuery)).rows
    const missing = confirmed.filter(row => !row.image_url?.trim()).map(row => row.name)
    console.log(JSON.stringify({ target, updated: updated.length, totalWithCovers: confirmed.length - missing.length, missing }))
  }
} finally {
  await catalog.end()
}

