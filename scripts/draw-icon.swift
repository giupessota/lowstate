import AppKit
// Draws the Cogitii "ii" app icon from the brand kit's geometry (app-icon.svg:
// on a 512 square, the 73×109 symbol at scale 3, offset 146.5, 92.5).
// mode "full": full-bleed square, no transparency (iOS rounds it itself).
// mode "mac": Apple's grid, an 824 rounded body inside 1024 with a margin.
let mode = CommandLine.arguments[1], out = CommandLine.arguments[2]
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1024, pixelsHigh: 1024, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
let context = NSGraphicsContext(bitmapImageRep: rep)!
NSGraphicsContext.current = context
let graphite = NSColor(srgbRed: 0x17/255, green: 0x17/255, blue: 0x17/255, alpha: 1)
let lime = NSColor(srgbRed: 0xD5/255, green: 0xF4/255, blue: 0x78/255, alpha: 1)
let body: NSRect = mode == "mac" ? NSRect(x: 100, y: 100, width: 824, height: 824) : NSRect(x: 0, y: 0, width: 1024, height: 1024)
graphite.setFill()
if mode == "mac" { NSBezierPath(roundedRect: body, xRadius: 185, yRadius: 185).fill() } else { body.fill() }
// SVG units → pixels; SVG's y grows downwards.
let unit = body.width / 512
func px(_ x: Double, _ y: Double) -> NSPoint {
  NSPoint(x: body.minX + (146.5 + 3 * x) * unit, y: body.maxY - (92.5 + 3 * y) * unit)
}
lime.setFill()
for cx in [15.0, 58.0] {
  let c = px(cx, 15), r = 15 * 3 * unit
  NSBezierPath(ovalIn: NSRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r)).fill()
}
for x in [0.0, 43.0] {
  let top = px(x, 38), w = 30 * 3 * unit, h = 71 * 3 * unit
  NSBezierPath(roundedRect: NSRect(x: top.x, y: top.y - h, width: w, height: h), xRadius: w / 2, yRadius: w / 2).fill()
}
NSGraphicsContext.restoreGraphicsState()
var data = rep.representation(using: .png, properties: [:])!
if mode == "full" {
  // iOS app icons must be opaque: redraw without the alpha channel.
  let opaque = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1024, pixelsHigh: 1024, bitsPerSample: 8, samplesPerPixel: 3, hasAlpha: false, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: opaque)
  rep.draw(in: NSRect(x: 0, y: 0, width: 1024, height: 1024))
  NSGraphicsContext.restoreGraphicsState()
  data = opaque.representation(using: .png, properties: [:])!
}
try! data.write(to: URL(fileURLWithPath: out))
