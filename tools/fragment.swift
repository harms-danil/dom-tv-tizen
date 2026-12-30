// Нарезает готовый круг на фрагменты (fragmented MP4) без перекодирования — для LG: приложение подаёт их проигрывателю
// по кругу (Tv.loop в platform/webos/js/tv.js), и повтор идёт без заминки. Фрагмент — от ключевого кадра, не короче 2 с
// (ключевые раз в 5 с — фрагменты по 5 с). Вход — H.264 + AAC: другое Tv.loop не сыграет.
//
//   swift tools/fragment.swift <вход.mp4> <выход.mp4> [звук.m4a] [--warm]
//
// --warm — вход сделан loop_fire --warm: картинку берём со второго ключевого кадра, разгон до него отбрасываем.
// Звук нужен 44–48 кГц: при 22 кГц на стыке слышна пауза. Перевести: afconvert -f m4af -d aac@48000 -c 2 -b 160000 <вход.mp4> <звук.m4a>
import AVFoundation
import Foundation
import UniformTypeIdentifiers

func fail(_ msg: String) -> Never { print("ошибка: \(msg)"); exit(1) }
let warmUp = CommandLine.arguments.contains("--warm"), args = CommandLine.arguments.filter { $0 != "--warm" }
guard args.count == 3 || args.count == 4 else { print("использование: swift fragment.swift <вход.mp4> <выход.mp4> [звук.m4a] [--warm]"); exit(2) }
guard !FileManager.default.fileExists(atPath: args[2]) else { fail("файл или папка «\(args[2])» уже есть") }

final class Parts: NSObject, AVAssetWriterDelegate {
    var data = Data(), count = 0
    func assetWriter(_ writer: AVAssetWriter, didOutputSegmentData segmentData: Data, segmentType: AVAssetSegmentType) {
        data.append(segmentData); if segmentType == .separable { count += 1 }
    }
}
// у нарезанного файла в конце ящик free с длиной круга (ниже); нарезать его снова нельзя — собьётся начало круга
if let f = FileHandle(forReadingAtPath: args[1]), let end = try? f.seekToEnd(), end > 16 {
    try? f.seek(toOffset: end - 16)
    if (try? f.read(upToCount: 8)) == Data([0, 0, 0, 16, 0x66, 0x72, 0x65, 0x65]) { fail("вход уже нарезан — нужен круг из loop_fire") }
}
let parts = Parts(), sem = DispatchSemaphore(value: 0)
Task {
    do {
        let asset = AVURLAsset(url: URL(fileURLWithPath: args[1]))
        let sndAsset = args.count == 4 ? AVURLAsset(url: URL(fileURLWithPath: args[3])) : asset
        guard let vt = try await asset.loadTracks(withMediaType: .video).first, let at = try await sndAsset.loadTracks(withMediaType: .audio).first else { fail("нужны и видео, и звук") }
        guard let pic = try await vt.load(.formatDescriptions).first, CMFormatDescriptionGetMediaSubType(pic) == kCMVideoCodecType_H264 else { fail("видео не H.264") }
        guard let snd = try await at.load(.formatDescriptions).first?.audioStreamBasicDescription, snd.mFormatID == kAudioFormatMPEG4AAC else { fail("звук не AAC, сначала переведите его (команда — в начале этого файла)") }
        guard snd.mSampleRate >= 44100 else { fail("звук ниже 44 кГц, сначала переведите его в 48 кГц (команда — в начале этого файла)") }
        let reader = try AVAssetReader(asset: asset), sndReader = try AVAssetReader(asset: sndAsset)
        let vOut = AVAssetReaderTrackOutput(track: vt, outputSettings: nil), aOut = AVAssetReaderTrackOutput(track: at, outputSettings: nil)
        reader.add(vOut); sndReader.add(aOut)
        let writer = AVAssetWriter(contentType: UTType(AVFileType.mp4.rawValue)!)
        writer.outputFileTypeProfile = .mpeg4AppleHLS
        writer.preferredOutputSegmentInterval = .indefinite      // без перекодирования границы ставим сами: flushSegment
        writer.initialSegmentStartTime = .zero
        writer.delegate = parts
        let vIn = AVAssetWriterInput(mediaType: .video, outputSettings: nil, sourceFormatHint: try await vt.load(.formatDescriptions).first)
        let aIn = AVAssetWriterInput(mediaType: .audio, outputSettings: nil, sourceFormatHint: try await at.load(.formatDescriptions).first)
        vIn.mediaTimeScale = try await vt.load(.naturalTimeScale)
        vIn.expectsMediaDataInRealTime = false; aIn.expectsMediaDataInRealTime = false
        writer.add(vIn); writer.add(aIn)
        guard reader.startReading(), sndReader.startReading(), writer.startWriting() else { fail((reader.error ?? writer.error)?.localizedDescription ?? "не начать") }
        writer.startSession(atSourceTime: .zero)

        func isKey(_ b: CMSampleBuffer) -> Bool {
            let a = CMSampleBufferGetSampleAttachmentsArray(b, createIfNecessary: false) as? [[CFString: Any]]
            return !((a?.first?[kCMSampleAttachmentKey_NotSync] as? Bool) ?? false)
        }
        func put(_ i: AVAssetWriterInput, _ b: CMSampleBuffer) {
            while !i.isReadyForMoreMediaData { usleep(1000) }
            guard i.append(b) else { fail(writer.error?.localizedDescription ?? "запись") }
        }
        // звук: по одному пакету AAC, впритык от нуля и чуть дальше конца видео — начало круга ложится поверх, паузы на стыке нет
        func nextVideo() -> CMSampleBuffer? {   // порции без кадров (метки конца) пропускаем
            while let b = vOut.copyNextSampleBuffer() { if CMSampleBufferGetNumSamples(b) > 0 { return b } }
            return nil
        }
        var v = nextVideo(), warm = CMTime.zero, zero = CMTime.zero   // zero — время первого кадра в круге
        if warmUp {
            guard let b = v else { fail("нет кадров") }
            zero = CMSampleBufferGetPresentationTimeStamp(b)
            v = nextVideo()
            while let b = v, !isKey(b) { v = nextVideo() }
            guard let b = v else { fail("второго ключевого кадра нет") }
            warm = CMSampleBufferGetPresentationTimeStamp(b) - zero
        }
        let len = try await vt.load(.timeRange).duration - warm
        if args.count == 3 {   // звук loop_fire пишет ровно на круг, а картинка с --warm длиннее на разгон
            let extra = CMTimeGetSeconds(len - (try await at.load(.timeRange).duration))
            if warmUp { guard abs(extra) < 0.03 else { fail("звук и картинка без разгона разной длины — вход сделан без loop_fire --warm?") } }
            else { guard extra < 1 else { fail("картинка длиннее звука на \(String(format: "%.1f", extra)) с — вход сделан loop_fire --warm? добавьте --warm") } }
        }
        var packs: [CMSampleBuffer] = []
        while let b = aOut.copyNextSampleBuffer() {
            // первые пакеты — разгон кодека, в них тишина; сколько его, сказано в пометке
            let trim = CMGetAttachment(b, key: kCMSampleBufferAttachmentKey_TrimDurationAtStart, attachmentModeOut: nil).map { CMTimeMakeFromDictionary(($0 as! CFDictionary)) } ?? .zero
            for n in 0..<CMSampleBufferGetNumSamples(b) {
                var one: CMSampleBuffer?
                CMSampleBufferCopySampleBufferForRange(allocator: nil, sampleBuffer: b, sampleRange: CFRange(location: n, length: 1), sampleBufferOut: &one)
                if let p = one, CMTimeMultiply(CMSampleBufferGetDuration(p), multiplier: Int32(n + 1)) > trim { packs.append(p) }
            }
        }
        guard let first = packs.first else { fail("звук пустой") }
        let tick = CMSampleBufferGetDuration(first), need = Int((CMTimeGetSeconds(len) / CMTimeGetSeconds(tick)).rounded(.up))
        let sound = (0..<need).map { n -> CMSampleBuffer in
            var t = CMSampleTimingInfo(duration: tick, presentationTimeStamp: CMTimeMultiply(tick, multiplier: Int32(n)), decodeTimeStamp: .invalid), out: CMSampleBuffer?
            CMSampleBufferCreateCopyWithNewTiming(allocator: nil, sampleBuffer: packs[n % packs.count], sampleTimingEntryCount: 1, sampleTimingArray: &t, sampleBufferOut: &out)
            guard let p = out else { fail("звук не разобрать") }
            for k in [kCMSampleBufferAttachmentKey_TrimDurationAtStart, kCMSampleBufferAttachmentKey_TrimDurationAtEnd] { CMRemoveAttachment(p, key: k) }
            return p
        }
        // дорожки идут вперемежку по времени; перед ключевым кадром, если с прошлого реза прошло 2 с, закрываем фрагмент
        func early(_ b: CMSampleBuffer) -> CMSampleBuffer {   // кадр раньше на длину разгона
            guard warm > .zero else { return b }
            let d = CMSampleBufferGetDecodeTimeStamp(b)
            var t = CMSampleTimingInfo(duration: CMSampleBufferGetDuration(b), presentationTimeStamp: CMSampleBufferGetPresentationTimeStamp(b) - warm, decodeTimeStamp: d.isNumeric ? d - warm : .invalid), out: CMSampleBuffer?
            guard CMSampleBufferGetNumSamples(b) == 1, t.presentationTimeStamp >= .zero,
                  CMSampleBufferCreateCopyWithNewTiming(allocator: nil, sampleBuffer: b, sampleTimingEntryCount: 1, sampleTimingArray: &t, sampleBufferOut: &out) == noErr, let p = out else { fail("кадр не сдвинуть") }
            return p
        }
        func time(_ b: CMSampleBuffer) -> Double {
            let d = CMSampleBufferGetDecodeTimeStamp(b)
            return CMTimeGetSeconds(d.isNumeric ? d : CMSampleBufferGetPresentationTimeStamp(b))
        }
        var n = 0, cut = 0.0
        v = v.map(early)
        while v != nil || n < need {
            if let b = v, n >= need || time(b) <= CMTimeGetSeconds(tick) * Double(n) {
                if isKey(b), time(b) - cut >= 1.9 { writer.flushSegment(); cut = time(b) }
                put(vIn, b); v = nextVideo().map(early)
            } else { put(aIn, sound[n]); n += 1 }
        }
        vIn.markAsFinished(); aIn.markAsFinished()
        await writer.finishWriting()
        guard reader.status == .completed, sndReader.status == .completed, writer.status == .completed else { fail((writer.error ?? reader.error)?.localizedDescription ?? "не закончено") }
        // последние 16 байт — ящик free с длиной круга (число и шкала): по ней приложение ставит следующий круг встык
        for x in [UInt32(16), 0x66726565, UInt32(len.value), UInt32(len.timescale)] { withUnsafeBytes(of: x.bigEndian) { parts.data.append(contentsOf: $0) } }
        try parts.data.write(to: URL(fileURLWithPath: args[2]), options: .withoutOverwriting)
        print("готово: \(args[2]) — фрагментов \(parts.count), длина круга \(len.value)/\(len.timescale) с")
    } catch { fail(error.localizedDescription) }
    sem.signal()
}
sem.wait()
