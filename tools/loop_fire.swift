// Делает из ролика огня бесшовный круг: последние FADE секунд плавно перетекают в начало, звук — так же.
// Выход — MP4 (H.264 + AAC), для LG (platform/webos/video). Для Samsung (720p, готовый круг) — tools/mux_fire.swift.
//
//   swift tools/loop_fire.swift <видео> <звук.wav> <выход.mp4> <Мбит/с> <высота кадра> [ключи]
//     --from 20            с какой секунды исходника
//     --take 61.5          сколько секунд исходника взять
//     --speed 2.5          ускорить (замедленную съёмку); кадры не теряются, растёт их частота
//     --repeat 4           сколько кругов записать в файл подряд: телевизор реже начинает его заново
//     --ready              ролик уже закольцован: картинку не сводить, только звук
//     --gop 5              секунд между ключевыми кадрами (обычно 2): на каждом неподвижный фон слегка вздрагивает
//     --warm 148           столько кадров приписать в начало для разгона кодировщика: без них первый кадр хуже остальных, и
//                          фон вздрагивает на стыке. Отрезает их tools/fragment.swift --warm. На последнем из них должен
//                          кончиться первый отрезок между ключевыми; если нет — программа скажет верное число
//     --crop x,y,ш,в      взять часть кадра (убрать чёрные полосы), пиксели исходника от левого верхнего угла
import AVFoundation
import Foundation

func fail(_ msg: String) -> Never { print("ошибка: \(msg)"); exit(1) }
let args = CommandLine.arguments
guard args.count >= 6, let mbit = Double(args[4]), let height = Int(args[5]), (0.1...200).contains(mbit), (120...4320).contains(height), height % 2 == 0 else {
    print("использование: swift loop_fire.swift <видео> <звук.wav> <выход.mp4> <Мбит/с> <высота кадра> [--from с] [--take с] [--speed раз] [--repeat раз] [--ready] [--gop с] [--warm кадров] [--crop x,y,ш,в]"); exit(2)
}
/* Один и тот же файл, как бы ни был записан путь (регистр букв, ссылки). */
func fileID(_ path: String) -> NSObject? { (try? URL(fileURLWithPath: path).resolvingSymlinksInPath().resourceValues(forKeys: [.fileResourceIdentifierKey]))?.fileResourceIdentifier as? NSObject }
if let out = fileID(args[3]), out == fileID(args[1]) || out == fileID(args[2]) { fail("выход совпадает с исходником") }
var isDir: ObjCBool = false
if FileManager.default.fileExists(atPath: args[3], isDirectory: &isDir), isDir.boolValue { fail("выход — папка, нужно имя файла") }
var skip = 0.0, take: Double? = nil, speed = 1.0, times = 1, ready = false, gopTime = 2.0, warmUp: Int32 = 0, crop: CGRect? = nil
var rest = Array(args.dropFirst(6))
func next(_ key: String) -> String { if rest.isEmpty { fail("после \(key) нет значения") }; return rest.removeFirst() }
func number(_ key: String, _ range: ClosedRange<Double>) -> Double {
    let t = next(key)
    guard let v = Double(t), range.contains(v) else { fail("\(key): «\(t)» не подходит") }
    return v
}
func area(_ key: String) -> CGRect {
    let t = next(key).split(separator: ",", omittingEmptySubsequences: false), n = t.compactMap { Double($0) }.filter(\.isFinite)
    guard t.count == 4, n.count == 4, n[2] >= 16, n[3] >= 16 else { fail("\(key): нужно x,y,ширина,высота, стороны от 16 пикселей") }
    return CGRect(x: n[0], y: n[1], width: n[2], height: n[3])
}
while !rest.isEmpty {
    let key = rest.removeFirst()
    switch key {
    case "--from": skip = number(key, 0...1e6)
    case "--take": take = number(key, 1...1e6)
    case "--speed": speed = number(key, 0.25...8)
    case "--repeat":
        let n = number(key, 1...50)
        guard n == n.rounded() else { fail("--repeat: нужно целое число") }
        times = Int(n)
    case "--ready": ready = true
    case "--gop": gopTime = number(key, 1...10)
    case "--warm": warmUp = Int32(number(key, 1...600))
    case "--crop": crop = area(key)
    default: fail("неизвестный ключ «\(key)»")
    }
}

/* Длительность кадра. minFrameDuration бывает неточной (33 мс вместо 33,37), и тогда кадры повторяются или пропадают,
   поэтому обычные частоты (23,976; 25; 29,97; 30; 50; 59,94; 60) берём ровно. */
func frameStep(_ t: AVAssetTrack) async throws -> CMTime {
    let rate = Double(try await t.load(.nominalFrameRate))
    for (n, d) in [(24000, 1001), (24, 1), (25, 1), (30000, 1001), (30, 1), (50, 1), (60000, 1001), (60, 1)] where abs(rate - Double(n) / Double(d)) < 0.012 {
        return CMTime(value: CMTimeValue(d), timescale: CMTimeScale(n))
    }
    return try await t.load(.minFrameDuration)
}

let sem = DispatchSemaphore(value: 0)
Task {
    do {
        let source = AVURLAsset(url: URL(fileURLWithPath: args[1])), sound = AVURLAsset(url: URL(fileURLWithPath: args[2]))
        guard let sv = try await source.loadTracks(withMediaType: .video).first else { fail("нет видеодорожки") }
        guard let s = try await sound.loadTracks(withMediaType: .audio).first else { fail("нет звуковой дорожки") }
        let src = try await sv.load(.naturalSize), step = try await frameStep(sv), sDur = try await sound.load(.duration)
        guard sDur > .zero else { fail("звук пустой") }
        guard try await sv.load(.preferredTransform).isIdentity else { fail("в ролике пометка поворота, она не учитывается — сначала перекодируйте его повёрнутым") }
        let part = crop ?? CGRect(origin: .zero, size: src)
        guard CGRect(origin: .zero, size: src).contains(part) else { fail("--crop выходит за кадр") }
        let scale = CGFloat(height) / part.height, size = CGSize(width: (part.width * scale / 2).rounded() * 2, height: CGFloat(height))

        // нужный кусок исходника, ускоренный; всё считаем целыми кадрами — иначе на стыке кадр повторится или пропадёт
        func frames(_ seconds: Double) -> Int32 { Int32((seconds / CMTimeGetSeconds(step)).rounded(.down)) }
        let left = CMTimeGetSeconds(try await sv.load(.timeRange).duration) - skip
        if let t = take, t > left + CMTimeGetSeconds(step) { fail("--take \(t): после --from осталось только \(String(format: "%.2f", left)) с") }
        let count = frames(min(left, take ?? left) + 0.001)
        let frame = CMTime(value: step.value * 10, timescale: CMTimeScale((Double(step.timescale) * 10 * speed).rounded()))
        let FADE = CMTimeMultiply(frame, multiplier: Int32((1.5 / CMTimeGetSeconds(frame)).rounded()))
        let full = CMTimeMultiply(frame, multiplier: count), fps = 1 / CMTimeGetSeconds(frame)
        guard count > 0, full > CMTimeMultiply(FADE, multiplier: 3) else { fail("ролик слишком короткий") }
        let video = AVMutableComposition()
        let v = video.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
        let piece = CMTimeRange(start: CMTimeMultiply(step, multiplier: frames(skip + 0.001)), duration: CMTimeMultiply(step, multiplier: count))
        try v.insertTimeRange(piece, of: sv, at: .zero)
        if speed != 1 { v.scaleTimeRange(CMTimeRange(start: .zero, duration: piece.duration), toDuration: full) }

        let head = ready ? CMTime.zero : FADE    // сколько начала уходит под хвост
        let len = full - head            // длина круга
        let seam = len - FADE            // отсюда хвост перетекает в начало
        let total = CMTimeMultiply(len, multiplier: Int32(times))
        let gop = Int32((gopTime / CMTimeGetSeconds(frame)).rounded())   // кадров между ключевыми
        let warm = CMTimeMultiply(frame, multiplier: warmUp)
        guard warmUp == 0 || (warm > FADE && warm < full) else { fail("--warm: нужно больше 1,5 с и меньше ролика") }
        let starts = (0..<times).map { warm + CMTimeMultiply(len, multiplier: Int32($0)) }

        // видео: [FADE…конец], поверх него хвост гаснет, а под ним уже идёт [0…FADE] — и круг снова начинается с FADE
        let comp = AVMutableComposition()
        func add(_ t: AVMediaType) -> AVMutableCompositionTrack { comp.addMutableTrack(withMediaType: t, preferredTrackID: kCMPersistentTrackID_Invalid)! }
        let top = add(.video), under = add(.video)
        if warmUp > 0 {   // разгон кончается тем же, чем круг: началом круга он и продолжится
            if ready { try top.insertTimeRange(CMTimeRange(start: full - warm, duration: warm), of: v, at: .zero) } else {
                try top.insertTimeRange(CMTimeRange(start: .zero, duration: warm - FADE), of: v, at: .zero)
                try top.insertTimeRange(CMTimeRange(start: .zero, duration: FADE), of: v, at: warm - FADE)
            }
        }
        for t in starts {
            try top.insertTimeRange(CMTimeRange(start: head, duration: len), of: v, at: t)
            if !ready { try under.insertTimeRange(CMTimeRange(start: .zero, duration: FADE), of: v, at: t + seam) }
        }
        let topI = AVMutableVideoCompositionLayerInstruction(assetTrack: top)
        for t in starts {
            topI.setOpacity(1, at: t)
            if !ready { topI.setOpacityRamp(fromStartOpacity: 1, toEndOpacity: 0, timeRange: CMTimeRange(start: t + seam, duration: FADE)) }
        }
        let underI = AVMutableVideoCompositionLayerInstruction(assetTrack: under)
        for i in [topI, underI] { i.setTransform(CGAffineTransform(translationX: -part.minX, y: -part.minY).concatenating(CGAffineTransform(scaleX: scale, y: scale)), at: .zero) }
        let ins = AVMutableVideoCompositionInstruction()
        ins.timeRange = CMTimeRange(start: .zero, duration: warm + total)
        ins.layerInstructions = ready ? [topI] : [topI, underI]
        let vc = AVMutableVideoComposition()
        vc.renderSize = size; vc.frameDuration = frame; vc.instructions = [ins]

        // звук: повторяем на всю длину и сводим шов так же
        let aTop = add(.audio), aUnder = add(.audio)
        var at = CMTime.zero, from = CMTimeMinimum(FADE, sDur)
        while at < total {
            let piece = CMTimeMinimum(sDur - from, total - at)
            if piece > .zero { try aTop.insertTimeRange(CMTimeRange(start: from, duration: piece), of: s, at: at); at = at + piece }
            from = .zero
        }
        try aUnder.insertTimeRange(CMTimeRange(start: .zero, duration: CMTimeMinimum(FADE, sDur)), of: s, at: total - FADE)
        let pTop = AVMutableAudioMixInputParameters(track: aTop), pUnder = AVMutableAudioMixInputParameters(track: aUnder)
        pTop.setVolumeRamp(fromStartVolume: 1, toEndVolume: 0, timeRange: CMTimeRange(start: total - FADE, duration: FADE))
        pUnder.setVolumeRamp(fromStartVolume: 0, toEndVolume: 1, timeRange: CMTimeRange(start: total - FADE, duration: FADE))
        let mix = AVMutableAudioMix(); mix.inputParameters = [pTop, pUnder]

        let reader = try AVAssetReader(asset: comp)
        let vOut = AVAssetReaderVideoCompositionOutput(videoTracks: ready ? [top] : [top, under], videoSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
        vOut.videoComposition = vc
        let aOut = AVAssetReaderAudioMixOutput(audioTracks: [aTop, aUnder], audioSettings: nil)
        aOut.audioMix = mix
        reader.add(vOut); reader.add(aOut)

        let outURL = URL(fileURLWithPath: args[3])
        unlink(outURL.path)   // не removeItem: тот удалил бы и папку, если вместо файла указали её
        let writer = try AVAssetWriter(outputURL: outURL, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true
        let vIn = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: Int(size.width), AVVideoHeightKey: Int(size.height),
            AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: Int(mbit * 1e6), AVVideoExpectedSourceFrameRateKey: Int(fps.rounded()),
                AVVideoMaxKeyFrameIntervalKey: Int(gop), AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel]])
        let aIn = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 160000])
        writer.add(vIn); writer.add(aIn)
        guard reader.startReading(), writer.startWriting() else { fail((reader.error ?? writer.error)?.localizedDescription ?? "не начать") }
        writer.startSession(atSourceTime: .zero)
        let group = DispatchGroup()
        for (i, o) in [(vIn, vOut as AVAssetReaderOutput), (aIn, aOut as AVAssetReaderOutput)] {
            group.enter()
            i.requestMediaDataWhenReady(on: DispatchQueue(label: "copy")) {
                while i.isReadyForMoreMediaData {
                    guard let b = o.copyNextSampleBuffer(), i.append(b) else { i.markAsFinished(); group.leave(); return }
                }
            }
        }
        await withCheckedContinuation { c in group.notify(queue: .global()) { c.resume() } }
        if reader.status == .failed { fail(reader.error?.localizedDescription ?? "чтение") }
        await writer.finishWriting()
        if writer.status != .completed { fail(writer.error?.localizedDescription ?? "запись не завершена") }
        if warmUp > 0 {
            let made = AVURLAsset(url: outURL), t = try await made.loadTracks(withMediaType: .video)[0], r = try AVAssetReader(asset: made), o = AVAssetReaderTrackOutput(track: t, outputSettings: nil)
            r.add(o); r.startReading()
            var keys: [CMTime] = []
            while keys.count < 2, let b = o.copyNextSampleBuffer() {
                let a = CMSampleBufferGetSampleAttachmentsArray(b, createIfNecessary: false) as? [[CFString: Any]]
                if CMSampleBufferGetNumSamples(b) > 0, !((a?.first?[kCMSampleAttachmentKey_NotSync] as? Bool) ?? false) { keys.append(CMSampleBufferGetPresentationTimeStamp(b)) }
            }
            r.cancelReading()
            guard keys.count == 2 else { fail("второго ключевого кадра нет") }
            let at = Int32((CMTimeGetSeconds(keys[1] - keys[0]) * fps).rounded())
            guard at == warmUp else { fail("ключевой кадр встал после \(at) кадров, а не \(warmUp): повторите с --warm \(at)") }
        }
        print(String(format: "готово: %@ — круг %.1f с × %d, %.2f кадра/с", outURL.path, CMTimeGetSeconds(len), times, fps))
    } catch { fail(error.localizedDescription) }
    sem.signal()
}
sem.wait()
