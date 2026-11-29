// Scores every photo in extension/js/photos.js for vibrance from its 960px preview.
// Prints TSV: id, vibrance score, mean saturation, colorfulness, gray fraction, mean brightness.
// Run: swiftc -O tools/score_photos.swift -o /tmp/gh-score && /tmp/gh-score > scores.tsv
import AppKit

let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let js = try! String(contentsOf: root.appendingPathComponent("extension/js/photos.js"), encoding: .utf8)
let json = String(js[js.range(of: "[")!.lowerBound ..< js.range(of: "];", options: .backwards)!.lowerBound]) + "]"
let photos = try! JSONSerialization.jsonObject(with: json.data(using: .utf8)!) as! [[String: Any]]

func fetch(_ url: String) -> Data? {
  var req = URLRequest(url: URL(string: url)!)
  req.setValue("GoldenHourDashboard/1.0 (photo curation script)", forHTTPHeaderField: "User-Agent")
  var out: Data?
  let sem = DispatchSemaphore(value: 0)
  URLSession.shared.dataTask(with: req) { d, r, _ in
    if (r as? HTTPURLResponse)?.statusCode == 200 { out = d }
    sem.signal()
  }.resume()
  sem.wait()
  return out
}

func score(_ data: Data) -> (Double, Double, Double, Double, Double)? {
  guard let src = NSImage(data: data)?.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
  let w = 160, h = 100
  var px = [UInt8](repeating: 0, count: w * h * 4)
  let ctx = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  ctx.interpolationQuality = .medium
  ctx.draw(src, in: CGRect(x: 0, y: 0, width: w, height: h))
  var sumS = 0.0, sumV = 0.0, gray = 0.0
  var rg = [Double](), yb = [Double]()
  for i in stride(from: 0, to: px.count, by: 4) {
    let r = Double(px[i]) / 255, g = Double(px[i + 1]) / 255, b = Double(px[i + 2]) / 255
    let mx = max(r, g, b), mn = min(r, g, b)
    let s = mx == 0 ? 0 : (mx - mn) / mx
    sumS += s; sumV += mx
    if s < 0.12 { gray += 1 }
    rg.append(r - g); yb.append(0.5 * (r + g) - b)
  }
  let n = Double(w * h)
  func meanStd(_ a: [Double]) -> (Double, Double) { let m = a.reduce(0, +) / Double(a.count); return (m, sqrt(a.map { ($0 - m) * ($0 - m) }.reduce(0, +) / Double(a.count))) }
  let (mrg, srg) = meanStd(rg), (myb, syb) = meanStd(yb)
  let colorfulness = sqrt(srg * srg + syb * syb) + 0.3 * sqrt(mrg * mrg + myb * myb)   // Hasler and Suesstrunk
  let meanS = sumS / n, meanV = sumV / n, grayFrac = gray / n
  // Vibrance: colorful and saturated, penalize washed-out gray frames and very dark ones.
  let vib = 100 * (0.55 * colorfulness * 2.5 + 0.45 * meanS) * (1 - 0.6 * grayFrac) * min(1, meanV / 0.35)
  return (vib, meanS, colorfulness, grayFrac, meanV)
}

for p in photos {
  let id = p["id"] as! String
  guard let d = fetch(p["preview"] as! String), let s = score(d) else { print("\(id)\tERR"); continue }
  print(String(format: "%@\t%.1f\t%.3f\t%.3f\t%.3f\t%.3f", id, s.0, s.1, s.2, s.3, s.4))
  usleep(150_000)
}
