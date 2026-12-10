import AppKit

// The Lowstate app icon, in Cogitii's language: an "L" built from the same
// pills as Cogitii's "ii" symbol, a lime period like the one in "cogitii.",
// and the "ii" itself, small, as the signature. Drawn on a 1024 square.
//   mode "full": full-bleed and opaque (iOS rounds it itself)
//   mode "mac":  Apple's grid, an 824 rounded body with a margin
//   mode "win":  a rounded body almost edge to edge, transparent corners
let mode = CommandLine.arguments[1], out = CommandLine.arguments[2]

let graphite = NSColor(srgbRed: 0x17/255, green: 0x17/255, blue: 0x17/255, alpha: 1)
let lime = NSColor(srgbRed: 0xD5/255, green: 0xF4/255, blue: 0x78/255, alpha: 1)
let offwhite = NSColor(srgbRed: 0xF5/255, green: 0xF5/255, blue: 0xF0/255, alpha: 1)

// The "L": one outline, round at both ends, square inside the corner.
// (x, top) is its top-left, `w` the stroke, `h` its height, `len` its foot.
func letterL(x: CGFloat, top: CGFloat, w: CGFloat, h: CGFloat, len: CGFloat) -> NSBezierPath {
  let r = w / 2, bottom = top + h
  let path = NSBezierPath()
  path.move(to: NSPoint(x: x, y: top + r))
  path.appendArc(withCenter: NSPoint(x: x + r, y: top + r), radius: r, startAngle: 180, endAngle: 0, clockwise: false)
  path.line(to: NSPoint(x: x + w, y: bottom - w))
  path.line(to: NSPoint(x: x + len - r, y: bottom - w))
  path.appendArc(withCenter: NSPoint(x: x + len - r, y: bottom - r), radius: r, startAngle: 270, endAngle: 90, clockwise: false)
  path.line(to: NSPoint(x: x + r, y: bottom))
  path.appendArc(withCenter: NSPoint(x: x + r, y: bottom - r), radius: r, startAngle: 90, endAngle: 180, clockwise: false)
  path.close()
  return path
}

func dot(_ cx: CGFloat, _ cy: CGFloat, _ r: CGFloat) -> NSBezierPath {
  NSBezierPath(ovalIn: NSRect(x: cx - r, y: cy - r, width: 2 * r, height: 2 * r))
}

// Cogitii's "ii" (brand kit geometry, 73 × 109 units) with its top-left at (x, y).
func ii(_ x: CGFloat, _ y: CGFloat, _ u: CGFloat) -> [NSBezierPath] {
  let pill = { (px: CGFloat) in
    NSBezierPath(roundedRect: NSRect(x: x + px * u, y: y + 38 * u, width: 30 * u, height: 71 * u), xRadius: 15 * u, yRadius: 15 * u)
  }
  return [dot(x + 15 * u, y + 15 * u, 15 * u), dot(x + 58 * u, y + 15 * u, 15 * u), pill(0), pill(43)]
}

let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1024, pixelsHigh: 1024, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
let context = NSGraphicsContext.current!.cgContext
// Work top-down, like the SVG: flip the y axis.
context.translateBy(x: 0, y: 1024)
context.scaleBy(x: 1, y: -1)
let inset: CGFloat = mode == "mac" ? 100 : mode == "win" ? 24 : 0
let size = 1024 - 2 * inset
graphite.setFill()
if mode == "mac" || mode == "win" {
  let radius: CGFloat = mode == "mac" ? 185 : 210
  NSBezierPath(roundedRect: NSRect(x: inset, y: inset, width: size, height: size), xRadius: radius, yRadius: radius).fill()
} else {
  NSRect(x: 0, y: 0, width: 1024, height: 1024).fill()
}
// Everything below is laid out on a 1024 square and scaled into the body.
context.translateBy(x: inset, y: inset)
context.scaleBy(x: size / 1024, y: size / 1024)

// "L." centered optically: the L and its period together span 262…790.
let stroke: CGFloat = 132
offwhite.setFill()
letterL(x: 262, top: 252, w: stroke, h: 520, len: 330).fill()
lime.setFill()
dot(262 + 330 + 40 + stroke / 2, 772 - stroke / 2, stroke / 2).fill()
// The signature, inside the corner iOS and macOS round off.
lime.withAlphaComponent(0.92).setFill()
ii(800, 790, 1.25).forEach { $0.fill() }

NSGraphicsContext.restoreGraphicsState()
var data = rep.representation(using: .png, properties: [:])!
if mode == "full" {
  // iOS app icons must be opaque: the drawing is copied onto a bitmap with
  // no alpha channel (straight through CoreGraphics; drawing the NSImageRep
  // into an alpha-less AppKit context left it all black).
  let space = CGColorSpace(name: CGColorSpace.sRGB)!
  let opaque = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
  opaque.draw(rep.cgImage!, in: CGRect(x: 0, y: 0, width: 1024, height: 1024))
  data = NSBitmapImageRep(cgImage: opaque.makeImage()!).representation(using: .png, properties: [:])!
}
try! data.write(to: URL(fileURLWithPath: out))
