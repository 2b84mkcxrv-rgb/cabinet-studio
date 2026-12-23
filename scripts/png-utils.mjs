import zlib from 'node:zlib'

/** 解码 8bit PNG（RGB / RGBA）为原始像素，用于在无图像库依赖时读取截图颜色 */
export function decodePng(buf) {
  let pos = 8, width = 0, height = 0, bitDepth = 0, colorType = 0
  const idat = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('ascii', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9] }
    if (type === 'IDAT') idat.push(data)
    pos += 12 + len
  }
  const raw = zlib.inflateSync(Buffer.concat(idat))
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : colorType === 4 ? 2 : 0
  if (!bpp || bitDepth !== 8) throw new Error(`unsupported png colorType=${colorType} bitDepth=${bitDepth}`)
  const stride = width * bpp
  const out = Buffer.alloc(height * stride)
  let prev = Buffer.alloc(stride)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride)
    const cur = out.subarray(y * stride, (y + 1) * stride)
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0
      const b = prev[x]
      const c = x >= bpp ? prev[x - bpp] : 0
      let v = line[x]
      if (f === 1) v += a
      else if (f === 2) v += b
      else if (f === 3) v += (a + b) >> 1
      else if (f === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      cur[x] = v & 255
    }
    prev = cur
  }
  return { width, height, bpp, data: out }
}

/** 取 PNG 中 [x0,x1]×[y0,y1]（0~1 比例）区域的平均 RGB */
export function regionAverage(png, x0, y0, x1, y1) {
  const { width, height, bpp, data } = png
  let r = 0, g = 0, b = 0, n = 0
  for (let y = Math.floor(height * y0); y < Math.floor(height * y1); y++) {
    for (let x = Math.floor(width * x0); x < Math.floor(width * x1); x++) {
      const i = (y * width + x) * bpp
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n++
    }
  }
  return [r / n, g / n, b / n].map((v) => Math.round(v * 10) / 10)
}
