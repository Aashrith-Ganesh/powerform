import Cocoa
import Vision

// Objective verification for the Freeform replica .app:
//  1. samples pixel colors at given points (chrome color parity check)
//  2. runs Vision OCR to confirm real Freeform UI labels render
// Usage: swift scripts/verify.swift <screenshot.png> [x,y x,y ...]

let args = CommandLine.arguments
guard args.count >= 2 else {
    print("usage: verify.swift <png> [x,y ...]")
    exit(1)
}
let pngURL = URL(fileURLWithPath: args[1])
guard let image = NSImage(contentsOf: pngURL),
      let tiff = image.tiffRepresentation,
      let rep = NSBitmapImageRep(data: tiff) else {
    print("ERROR: cannot load \(args[1])")
    exit(1)
}

print("== PIXEL SAMPLES ==")
let points: [String] = args.count > 2 ? Array(args.dropFirst(2)) : ["0.08,0.5", "0.55,0.55", "0.5,0.05"]
func coord(_ raw: String, extent: Int) -> Int? {
    if let fraction = Double(raw), fraction > 0, fraction < 1 {
        return Int((fraction * Double(extent)).rounded())
    }
    return Int(raw)
}
for point in points {
    let parts = point.split(separator: ",")
    guard parts.count == 2,
          let x = coord(String(parts[0]), extent: rep.pixelsWide),
          let y = coord(String(parts[1]), extent: rep.pixelsHigh) else { continue }
    guard let color = rep.colorAt(x: x, y: y) else { continue }
    let r = Int((color.redComponent * 255).rounded())
    let g = Int((color.greenComponent * 255).rounded())
    let b = Int((color.blueComponent * 255).rounded())
    print(String(format: "(%d,%d) = #%02X%02X%02X", x, y, r, g, b))
}

print("== OCR LABELS ==")
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
let handler = VNImageRequestHandler(url: pngURL, options: [:])
do {
    try handler.perform([request])
    let observations = request.results ?? []
    for observation in observations.prefix(60) {
        if let candidate = observation.topCandidates(1).first {
            print(candidate.string)
        }
    }
} catch {
    print("OCR ERROR: \(error)")
}