// Делает бесшовную петлю из отрезка [start, end] ролика: последние fade секунд плавно перетекают
// в начало (наплыв), поэтому при повторе конец переходит ровно в первый кадр. Звук вшивается по кругу.
// Выход — MP4 (H.264 + AAC), 1280×720. Длина петли = end − start − fade.
//
//   swift tools/loop_cut.swift <видео.mp4> <звук.wav> <выход.mp4> <start_с> <end_с> [fade_с=1.2]
import AVFoundation
import Foundation

let a = CommandLine.arguments
guard a.count >= 6 else {
    print("использование: swift loop_cut.swift <видео> <звук.wav> <выход.mp4> <start_с> <end_с> [fade_с]"); exit(2)
}
let (vURL, sURL, oURL) = (URL(fileURLWithPath: a[1]), URL(fileURLWithPath: a[2]), URL(fileURLWithPath: a[3]))
let start = Double(a[4])!, end = Double(a[5])!, fade = a.count > 6 ? Double(a[6])! : 1.2
func T(_ s: Double) -> CMTime { CMTime(seconds: s, preferredTimescale: 600) }
func fail(_ m: String) -> Never { print("ошибка: \(m)"); exit(1) }

let sem = DispatchSemaphore(value: 0)
Task {
    do {
        let v = AVURLAsset(url: vURL), s = AVURLAsset(url: sURL)
        guard let vt = try await v.loadTracks(withMediaType: .video).first else { fail("нет видео") }
        guard let st = try await s.loadTracks(withMediaType: .audio).first else { fail("нет звука") }
        let size = try await vt.load(.naturalSize)
        let fps = try await vt.load(.nominalFrameRate)
        let sDur = try await s.load(.duration)
        let L = end - start - fade                     // длина петли
        guard L > fade else { fail("слишком короткий отрезок") }

        let comp = AVMutableComposition()
        let A = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
        let B = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
        // A: основной отрезок [start+fade, end] на всю петлю.
        try A.insertTimeRange(CMTimeRange(start: T(start + fade), end: T(end)), of: vt, at: .zero)
        // B: начало [start, start+fade] появляется поверх в последние fade секунд.
        try B.insertTimeRange(CMTimeRange(start: T(start), end: T(start + fade)), of: vt, at: T(L - fade))

        let instrMain = AVMutableVideoCompositionInstruction()
        instrMain.timeRange = CMTimeRange(start: .zero, end: T(L - fade))
        instrMain.layerInstructions = [AVMutableVideoCompositionLayerInstruction(assetTrack: A)]
        let instrFade = AVMutableVideoCompositionInstruction()
        instrFade.timeRange = CMTimeRange(start: T(L - fade), end: T(L))
        let lb = AVMutableVideoCompositionLayerInstruction(assetTrack: B)
        lb.setOpacityRamp(fromStartOpacity: 0, toEndOpacity: 1, timeRange: instrFade.timeRange)
        instrFade.layerInstructions = [lb, AVMutableVideoCompositionLayerInstruction(assetTrack: A)]
        let vc = AVMutableVideoComposition()
        vc.instructions = [instrMain, instrFade]
        vc.renderSize = size
        vc.frameDuration = CMTime(value: 1, timescale: CMTimeScale(max(fps.rounded(), 24)))

        // Звук по кругу на всю петлю; на краях короткое затухание — без щелчка на стыке.
        let C = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
        var t = CMTime.zero
        while t < T(L) {
            let left = CMTimeSubtract(T(L), t), piece = CMTimeCompare(sDur, left) <= 0 ? sDur : left
            try C.insertTimeRange(CMTimeRange(start: .zero, duration: piece), of: st, at: t)
            t = CMTimeAdd(t, piece)
        }
        let mixP = AVMutableAudioMixInputParameters(track: C)
        mixP.setVolumeRamp(fromStartVolume: 0, toEndVolume: 1, timeRange: CMTimeRange(start: .zero, duration: T(0.3)))
        mixP.setVolumeRamp(fromStartVolume: 1, toEndVolume: 0, timeRange: CMTimeRange(start: T(L - 0.3), end: T(L)))
        let mix = AVMutableAudioMix(); mix.inputParameters = [mixP]

        unlink(oURL.path)   // не removeItem: тот удалил бы и папку, если вместо файла указали её
        guard let exp = AVAssetExportSession(asset: comp, presetName: AVAssetExportPreset1280x720) else { fail("нет экспорта") }
        exp.outputURL = oURL; exp.outputFileType = .mp4; exp.shouldOptimizeForNetworkUse = true
        exp.videoComposition = vc; exp.audioMix = mix
        exp.timeRange = CMTimeRange(start: .zero, end: T(L))
        await exp.export()
        if exp.status != .completed { fail(exp.error?.localizedDescription ?? "экспорт не завершён") }
        print(String(format: "готово: %@ (петля %.2f с)", oURL.lastPathComponent, L))
    } catch { fail(error.localizedDescription) }
    sem.signal()
}
sem.wait()
