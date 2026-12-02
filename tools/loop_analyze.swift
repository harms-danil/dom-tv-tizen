// Ищет точки для бесшовной петли: пару кадров (начало, конец), которые похожи сильнее всего.
// Кадры берутся 5 раз в секунду, уменьшаются до 64×36 в оттенках серого и сравниваются по средней разнице.
//
//   swift tools/loop_analyze.swift <видео.mp4> [минимальная длина петли, с]
import AVFoundation
import CoreGraphics
import Foundation

let args = CommandLine.arguments
guard args.count >= 2 else { print("использование: swift loop_analyze.swift <видео.mp4> [мин_длина_с]"); exit(2) }
let url = URL(fileURLWithPath: args[1])
let minLoop = args.count > 2 ? Double(args[2])! : 6.0
let fps = 5.0, W = 64, H = 36

func gray(_ img: CGImage) -> [Float] {
    var px = [UInt8](repeating: 0, count: W * H)
    let ctx = CGContext(data: &px, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W,
                        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
    ctx.interpolationQuality = .medium
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: W, height: H))
    return px.map { Float($0) }
}

let sem = DispatchSemaphore(value: 0)
Task {
    let asset = AVURLAsset(url: url)
    let dur = try! await asset.load(.duration).seconds
    let gen = AVAssetImageGenerator(asset: asset)
    gen.requestedTimeToleranceBefore = .zero
    gen.requestedTimeToleranceAfter = .zero
    gen.appliesPreferredTrackTransform = true
    var frames: [[Float]] = []
    var t = 0.0
    while t < dur - 0.05 {
        let (img, _) = try! await gen.image(at: CMTime(seconds: t, preferredTimescale: 600))
        frames.append(gray(img))
        t += 1.0 / fps
    }
    func diff(_ a: [Float], _ b: [Float]) -> Float {
        var s: Float = 0
        for k in 0..<a.count { s += abs(a[k] - b[k]) }
        return s / Float(a.count)
    }
    // Типичная разница соседних кадров — масштаб «насколько заметен скачок».
    var step: Float = 0
    for i in 1..<frames.count { step += diff(frames[i - 1], frames[i]) }
    step /= Float(frames.count - 1)

    var best: [(Float, Int, Int)] = []
    let minGap = Int(minLoop * fps)
    for i in 0..<frames.count where i + minGap < frames.count {
        for j in (i + minGap)..<frames.count {
            best.append((diff(frames[i], frames[j]), i, j))
        }
    }
    best.sort { $0.0 < $1.0 }
    print(String(format: "длительность %.2f с, кадров %d, обычная разница соседних кадров %.2f", dur, frames.count, step))
    print("лучшие пары (разница; начало → конец; длина петли):")
    var shown = 0
    var used: [(Int, Int)] = []
    for (d, i, j) in best {
        if used.contains(where: { abs($0.0 - i) < 3 && abs($0.1 - j) < 3 }) { continue }
        used.append((i, j))
        print(String(format: "  %.2f (%.1f× обычного шага); %.1f с → %.1f с; %.1f с",
                     d, d / step, Double(i) / fps, Double(j) / fps, Double(j - i) / fps))
        shown += 1
        if shown == 6 { break }
    }
    sem.signal()
}
sem.wait()
