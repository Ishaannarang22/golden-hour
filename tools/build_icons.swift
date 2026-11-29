// Renders the Golden Hour icons (a low sun over a horizon) and the Web Store promo tile.
// Run: swiftc -O tools/build_icons.swift -o /tmp/gh-icons && /tmp/gh-icons
import AppKit

let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let sky = NSColor(calibratedRed: 0.13, green: 0.20, blue: 0.24, alpha: 1)      // deep dusk
let sun = NSColor(calibratedRed: 0.96, green: 0.74, blue: 0.40, alpha: 1)      // golden
let sea = NSColor(calibratedRed: 0.22, green: 0.36, blue: 0.40, alpha: 1)
let line = NSColor(calibratedRed: 0.99, green: 0.93, blue: 0.82, alpha: 1)

func png(_ w: Int, _ h: Int, _ path: String, draw: (CGContext, CGFloat, CGFloat) -> Void) {
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8, samplesPerPixel: 4,
                             hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  draw(NSGraphicsContext.current!.cgContext, CGFloat(w), CGFloat(h))
  NSGraphicsContext.restoreGraphicsState()
  let url = root.appendingPathComponent(path)
  try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
  try! rep.representation(using: .png, properties: [:])!.write(to: url)
}

func scene(_ c: CGContext, _ rect: CGRect, radius: CGFloat, sunX: CGFloat? = nil) {
  let s = min(rect.width, rect.height)
  let clip = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
  c.addPath(clip); c.clip()
  c.setFillColor(sky.cgColor); c.fill(rect)
  let horizon = rect.minY + rect.height * 0.40
  let r = s * 0.24
  c.setFillColor(sun.cgColor)
  let cx = sunX ?? rect.midX
  c.fillEllipse(in: CGRect(x: cx - r, y: horizon - r * 0.35, width: r * 2, height: r * 2))
  c.setFillColor(sea.cgColor)
  c.fill(CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: horizon - rect.minY))
  c.setFillColor(line.cgColor)
  c.fill(CGRect(x: rect.minX, y: horizon - max(1, s * 0.012), width: rect.width, height: max(1, s * 0.024)))
  // two calm reflections on the water
  c.setFillColor(sun.withAlphaComponent(0.55).cgColor)
  for (i, wd) in [0.30, 0.18].enumerated() {
    let y = horizon - s * (0.09 + 0.08 * CGFloat(i))
    c.fill(CGRect(x: cx - s * wd / 2, y: y, width: s * wd, height: max(1, s * 0.022)))
  }
}

for size in [16, 32, 48, 128] {
  png(size, size, "extension/icons/icon\(size).png") { c, w, h in
    let inset = size >= 48 ? w * 0.06 : 0
    scene(c, CGRect(x: inset, y: inset, width: w - inset * 2, height: h - inset * 2), radius: w * 0.22)
  }
}

// Small promo tile for the Web Store (440x280).
png(440, 280, "store/promo-440x280.png") { c, w, h in
  scene(c, CGRect(x: 0, y: 0, width: w, height: h), radius: 0, sunX: w * 0.84)
  let title = NSAttributedString(string: "Golden Hour", attributes: [
    .font: NSFont(name: "Georgia-Bold", size: 36) ?? NSFont.boldSystemFont(ofSize: 36), .foregroundColor: NSColor.white])
  title.draw(at: NSPoint(x: 30, y: h * 0.62))
  let sub = NSAttributedString(string: "A calm new tab", attributes: [.font: NSFont.systemFont(ofSize: 17, weight: .medium), .foregroundColor: NSColor.white.withAlphaComponent(0.85)])
  sub.draw(at: NSPoint(x: 32, y: h * 0.62 - 26))
}
print("icons written")
