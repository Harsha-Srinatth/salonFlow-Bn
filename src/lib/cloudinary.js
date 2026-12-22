import { v2 as cloudinary } from "cloudinary"

let configured = false

function ensureCloudinaryConfigured() {
  if (configured) return true
  const cloudName = `${process.env.CLOUDINARY_CLOUD_NAME ?? ""}`.trim()
  const apiKey = `${process.env.CLOUDINARY_API_KEY ?? ""}`.trim()
  const apiSecret = `${process.env.CLOUDINARY_API_SECRET ?? ""}`.trim()
  if (!cloudName || !apiKey || !apiSecret) return false
  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  })
  configured = true
  return true
}

export async function uploadServiceImageDataUri(dataUri) {
  if (!ensureCloudinaryConfigured()) {
    throw Object.assign(new Error("Cloudinary is not configured"), { code: "CLOUDINARY_NOT_CONFIGURED" })
  }
  const value = `${dataUri ?? ""}`.trim()
  const header = /^data:image\/(png|jpe?g|webp|gif);base64,/i.exec(value)
  if (!header) {
    throw Object.assign(new Error("Only image files are supported"), { code: "BAD_REQUEST" })
  }
  // Rough guardrail to avoid huge payloads over JSON.
  if (value.length > 8 * 1024 * 1024) {
    throw Object.assign(new Error("Image is too large"), { code: "BAD_REQUEST" })
  }
  // The declared MIME type is client-controlled: check the payload is base64 and that its
  // leading bytes really are one of the allowed image formats before it leaves the server.
  const payload = value.slice(header[0].length)
  if (!payload || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) {
    throw Object.assign(new Error("Only image files are supported"), { code: "BAD_REQUEST" })
  }
  const head = Buffer.from(payload.slice(0, 64), "base64")
  const isPng = head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  const isJpeg = head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
  const isGif = head.length >= 6 && /^GIF8[79]a$/.test(head.subarray(0, 6).toString("latin1"))
  const isWebp = head.length >= 12 && head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP"
  if (!isPng && !isJpeg && !isGif && !isWebp) {
    throw Object.assign(new Error("Only image files are supported"), { code: "BAD_REQUEST" })
  }
  const uploaded = await cloudinary.uploader.upload(value, {
    folder: "sahasra/services",
    resource_type: "image",
    timeout: 60_000,
  })
  return {
    url: uploaded.secure_url ?? uploaded.url ?? "",
    publicId: uploaded.public_id ?? "",
  }
}
