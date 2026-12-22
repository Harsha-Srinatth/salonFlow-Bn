import { randomUUID } from "node:crypto"

// A caller-supplied id is echoed into logs and the response header, so only a short, plain
// token is accepted; anything else (oversized, or shaped to forge log lines) gets a fresh id.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/

export function attachRequestId(req, res, next) {
  const supplied = req.headers["x-request-id"]
  const requestId = typeof supplied === "string" && SAFE_REQUEST_ID.test(supplied) ? supplied : randomUUID()
  req.requestId = requestId
  res.setHeader("x-request-id", requestId)
  next()
}
